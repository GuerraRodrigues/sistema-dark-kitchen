import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DUMMY_PASSWORD_HASH,
  ROLES,
  bearerToken,
  clearSessionCookie,
  createSessionToken,
  hashSessionToken,
  hasRole,
  parseCookies,
  publicUser,
  sessionCookie,
  verifyPassword,
  SESSION_COOKIE,
} from "./src/auth.js";
import { loadConfig } from "./src/config.js";
import { createPool } from "./src/db.js";
import {
  calculateMetrics,
  lowStockIngredients,
  salesBy,
  topProducts,
} from "./src/domain.js";
import { HttpError, ValidationError } from "./src/errors.js";
import { PostgresRepository } from "./src/postgres-repository.js";

const MAX_BODY_BYTES = 1_000_000;
const READ_ROLES = ["admin", "operator", "viewer"];
const OPERATOR_ROLES = ["admin", "operator"];
const ADMIN_ROLES = ["admin"];

export async function createAppServer({
  repository,
  config = loadConfig(),
  seedDemo = config.seedDemo,
  admin = config.admin,
  allowDemoReset = config.allowDemoReset,
} = {}) {
  if (!repository) {
    throw new Error("createAppServer requer um repositório. Use PostgreSQL no servidor real.");
  }

  await repository.initialize({ seedDemo, admin });

  const loginAttempts = new Map();
  const sessionTtlMs = config.sessionTtlHours * 60 * 60 * 1000;

  const server = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const route = `${request.method} ${url.pathname}`;

      if (!applyCors(request, response, config)) {
        return sendJson(response, 403, { error: "Origem não permitida." });
      }
      if (request.method === "OPTIONS") {
        response.writeHead(204, { "cache-control": "no-store" });
        return response.end();
      }

      if (route === "GET /api/health") {
        try {
          await repository.health();
          return sendJson(response, 200, {
            status: "ok",
            service: "painel-dark-kitchen",
            database: "ok",
          });
        } catch {
          return sendJson(response, 503, {
            status: "error",
            service: "painel-dark-kitchen",
            database: "error",
          });
        }
      }

      if (route === "POST /api/auth/login") {
        return await handleLogin(request, response);
      }

      const auth = await authenticate(request);
      if (!auth) {
        return sendJson(response, 401, { error: "Autenticação necessária." });
      }
      if (!isOriginAllowedForCookieMutation(request, auth, config)) {
        return sendJson(response, 403, { error: "Origem não permitida." });
      }

      if (route === "GET /api/auth/me") {
        return sendJson(response, 200, { user: publicUser(auth.user) });
      }

      if (route === "POST /api/auth/logout") {
        await repository.revokeSession(auth.tokenHash);
        response.setHeader(
          "set-cookie",
          clearSessionCookie({ secure: config.cookieSecure }),
        );
        return sendJson(response, 200, { ok: true });
      }

      if (route === "GET /api/users") {
        requireRole(auth.user, ADMIN_ROLES);
        return sendJson(response, 200, await repository.listUsers());
      }

      if (route === "POST /api/users") {
        requireRole(auth.user, ADMIN_ROLES);
        const body = await readJsonBody(request);
        validateUserPayload(body);
        const user = await repository.createUser(body);
        return sendJson(response, 201, user);
      }

      if (route === "GET /api/state") {
        requireRole(auth.user, READ_ROLES);
        return sendJson(response, 200, await repository.getState());
      }

      if (route === "POST /api/reset") {
        requireRole(auth.user, ADMIN_ROLES);
        if (!allowDemoReset) {
          throw new HttpError(
            403,
            "Reset de demonstração desativado. Defina ALLOW_DEMO_RESET=true apenas se tiver certeza.",
          );
        }
        return sendJson(response, 200, await repository.resetDemo());
      }

      if (route === "GET /api/orders") {
        requireRole(auth.user, READ_ROLES);
        return sendJson(response, 200, await repository.listOrders(url.searchParams.get("status")));
      }

      if (route === "POST /api/orders") {
        requireRole(auth.user, OPERATOR_ROLES);
        const draft = await readJsonBody(request);
        validateOrderPayload(draft);
        return sendJson(response, 201, await repository.createOrder(draft));
      }

      const orderStatusMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/status$/);
      if (request.method === "PATCH" && orderStatusMatch) {
        requireRole(auth.user, OPERATOR_ROLES);
        const body = await readJsonBody(request);
        if (typeof body.status !== "string") {
          throw new ValidationError(["Informe o novo status do pedido."]);
        }
        const order = await repository.updateOrderStatus(
          decodeURIComponent(orderStatusMatch[1]),
          body,
        );
        return sendJson(response, 200, order);
      }

      const brandMatch = url.pathname.match(/^\/api\/brands\/([^/]+)$/);
      if (request.method === "PATCH" && brandMatch) {
        requireRole(auth.user, ADMIN_ROLES);
        const body = await readJsonBody(request);
        if (typeof body.open !== "boolean") {
          throw new ValidationError(["Informe open como true ou false."]);
        }
        return sendJson(
          response,
          200,
          await repository.updateBrand(decodeURIComponent(brandMatch[1]), body.open),
        );
      }

      const productMatch = url.pathname.match(/^\/api\/products\/([^/]+)$/);
      if (request.method === "PATCH" && productMatch) {
        requireRole(auth.user, ADMIN_ROLES);
        const body = await readJsonBody(request);
        if (typeof body.available !== "boolean") {
          throw new ValidationError(["Informe available como true ou false."]);
        }
        return sendJson(
          response,
          200,
          await repository.updateProduct(decodeURIComponent(productMatch[1]), body.available),
        );
      }

      const ingredientAdjustMatch = url.pathname.match(/^\/api\/ingredients\/([^/]+)\/adjust$/);
      if (request.method === "POST" && ingredientAdjustMatch) {
        requireRole(auth.user, OPERATOR_ROLES);
        const body = await readJsonBody(request);
        const delta = Number(body.delta);
        if (!Number.isFinite(delta)) {
          throw new ValidationError(["Informe um ajuste numérico válido."]);
        }
        return sendJson(
          response,
          200,
          await repository.adjustIngredient(decodeURIComponent(ingredientAdjustMatch[1]), delta),
        );
      }

      if (route === "GET /api/reports/summary") {
        requireRole(auth.user, READ_ROLES);
        const state = await repository.getState();
        return sendJson(response, 200, {
          metrics: calculateMetrics(state),
          salesByBrand: salesBy(state, "brandId"),
          salesByChannel: salesBy(state, "channel"),
          topProducts: topProducts(state),
          lowStock: lowStockIngredients(state),
        });
      }

      return sendJson(response, 404, { error: "Rota não encontrada." });
    } catch (error) {
      const status = error.statusCode || 500;
      if (status >= 500) console.error(error);
      const payload = {
        error: status === 500 ? "Erro interno do servidor." : error.message,
      };
      if (error instanceof ValidationError) payload.errors = error.errors;
      else if (error.details) Object.assign(payload, error.details);
      return sendJson(response, status, payload);
    }
  });

  async function handleLogin(request, response) {
    const body = await readJsonBody(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const attemptKey = `${request.socket.remoteAddress || "unknown"}:${email}`;
    const now = Date.now();
    const windowMs = config.loginWindowMinutes * 60 * 1000;
    const recentAttempts = (loginAttempts.get(attemptKey) || []).filter(
      (timestamp) => now - timestamp < windowMs,
    );
    if (recentAttempts.length >= config.loginMaxAttempts) {
      loginAttempts.set(attemptKey, recentAttempts);
      return sendJson(response, 429, {
        error: "Muitas tentativas de login. Tente novamente mais tarde.",
      });
    }

    const user = email ? await repository.findUserByEmail(email) : null;
    const passwordOk = await verifyPassword(password, user?.passwordHash || DUMMY_PASSWORD_HASH);
    if (!user || !user.active || !passwordOk) {
      recentAttempts.push(now);
      loginAttempts.set(attemptKey, recentAttempts);
      return sendJson(response, 401, { error: "E-mail ou senha inválidos." });
    }

    loginAttempts.delete(attemptKey);
    const token = createSessionToken();
    const expiresAt = new Date(now + sessionTtlMs);
    await repository.createSession(user.id, hashSessionToken(token), expiresAt);
    response.setHeader(
      "set-cookie",
      sessionCookie(token, {
        maxAgeSeconds: sessionTtlMs / 1000,
        secure: config.cookieSecure,
      }),
    );
    return sendJson(response, 200, {
      user: publicUser(user),
      token,
      expiresAt: expiresAt.toISOString(),
    });
  }

  async function authenticate(request) {
    const bearer = bearerToken(request);
    const cookie = parseCookies(request.headers.cookie || "")[SESSION_COOKIE];
    const token = bearer || cookie;
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const session = await repository.findSession(tokenHash);
    if (!session || session.revokedAt || !session.user?.active) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
    return {
      user: session.user,
      tokenHash,
      via: bearer ? "bearer" : "cookie",
    };
  }

  return { server, repository };
}

function requireRole(user, roles) {
  if (!hasRole(user, roles)) {
    throw new HttpError(403, "Você não tem permissão para esta ação.");
  }
}

function validateUserPayload(body) {
  const errors = [];
  if (typeof body.name !== "string" || !body.name.trim()) errors.push("Informe o nome.");
  if (typeof body.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
    errors.push("Informe um e-mail válido.");
  }
  if (typeof body.password !== "string" || body.password.length < 12) {
    errors.push("A senha deve ter pelo menos 12 caracteres.");
  }
  if (!ROLES.includes(body.role)) errors.push("Perfil inválido.");
  if (errors.length) throw new ValidationError(errors);
  body.email = body.email.trim().toLowerCase();
  body.name = body.name.trim();
}

function validateOrderPayload(draft) {
  const errors = [];
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    throw new ValidationError(["Informe os dados do pedido."]);
  }
  for (const field of ["brandId", "customer", "neighborhood"]) {
    if (typeof draft[field] !== "string") errors.push(`Informe ${field} como texto.`);
  }
  for (const field of ["channel", "payment", "notes"]) {
    if (draft[field] !== undefined && typeof draft[field] !== "string") {
      errors.push(`Informe ${field} como texto.`);
    }
  }
  for (const field of ["deliveryFee", "discount"]) {
    if (draft[field] !== undefined && (!Number.isFinite(Number(draft[field])) || Number(draft[field]) < 0)) {
      errors.push(`Informe ${field} como número maior ou igual a zero.`);
    }
  }
  if (Array.isArray(draft.items)) {
    for (const item of draft.items) {
      if (!item || typeof item.productId !== "string") {
        errors.push("Cada item precisa de productId.");
        break;
      }
    }
  }
  if (errors.length) throw new ValidationError([...new Set(errors)]);
}

function applyCors(request, response, config) {
  const origin = request.headers.origin;
  if (!origin) return true;
  if (!config.corsOrigins.includes(origin)) return request.method !== "OPTIONS";
  response.setHeader("access-control-allow-origin", origin);
  response.setHeader("access-control-allow-credentials", "true");
  response.setHeader("access-control-allow-headers", "authorization, content-type");
  response.setHeader("access-control-allow-methods", "GET, POST, PATCH, OPTIONS");
  response.setHeader("vary", "Origin");
  return true;
}

function isOriginAllowedForCookieMutation(request, auth, config) {
  if (auth.via !== "cookie" || ["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
  const origin = request.headers.origin;
  if (!origin) return true;
  if (config.corsOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "Corpo da requisição muito grande.");
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "JSON inválido.");
  }
}

function sendJson(response, status, payload) {
  if (response.writableEnded) return;
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const config = loadConfig();
  const pool = createPool(config);
  const repository = new PostgresRepository(pool);
  const { server } = await createAppServer({ repository, config });
  server.listen(config.port, config.host, () => {
    console.log(`Painel Dark Kitchen API em http://${config.host}:${config.port}`);
    console.log(`Teste rápido: http://localhost:${config.port}/api/health`);
  });

  const shutdown = () => {
    server.close(async () => {
      await repository.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
