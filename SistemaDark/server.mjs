import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createSeedState } from "./src/data.js";
import {
  calculateMetrics,
  canTransition,
  deductStockForOrder,
  lowStockIngredients,
  salesBy,
  topProducts,
  validateNewOrder,
} from "./src/domain.js";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const defaultStatePath = path.join(rootDir, "data", "state.json");
const MAX_BODY_BYTES = 1_000_000;

export async function createAppServer({ statePath = defaultStatePath } = {}) {
  let state = await loadState(statePath);

  async function persist() {
    await mkdir(path.dirname(statePath), { recursive: true });
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }

  async function resetState() {
    state = createSeedState();
    await persist();
    return state;
  }

  const server = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const route = `${request.method} ${url.pathname}`;

      if (route === "GET /api/health") {
        return sendJson(response, 200, { status: "ok", service: "painel-dark-kitchen" });
      }

      if (route === "GET /api/state") {
        return sendJson(response, 200, state);
      }

      if (route === "POST /api/reset") {
        return sendJson(response, 200, await resetState());
      }

      if (route === "GET /api/orders") {
        const status = url.searchParams.get("status");
        const orders = status
          ? state.orders.filter((order) => order.status === status)
          : state.orders;
        return sendJson(response, 200, orders);
      }

      if (route === "POST /api/orders") {
        const draft = await readJsonBody(request);
        const errors = validateNewOrder(state, draft);
        if (errors.length > 0) {
          return sendJson(response, 422, { errors });
        }

        const order = buildOrder(state, draft);
        state.orders.unshift(order);
        state.nextOrderNumber += 1;
        await persist();
        return sendJson(response, 201, order);
      }

      const orderStatusMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/status$/);
      if (request.method === "PATCH" && orderStatusMatch) {
        const order = state.orders.find((candidate) => candidate.id === orderStatusMatch[1]);
        if (!order) return sendJson(response, 404, { error: "Pedido não encontrado." });

        const body = await readJsonBody(request);
        const targetStatus = body.status;
        if (!canTransition(order.status, targetStatus)) {
          return sendJson(response, 409, {
            error: `Não é possível mover o pedido de ${order.status} para ${targetStatus}.`,
          });
        }

        if (targetStatus === "preparando") {
          const stockResult = deductStockForOrder(state, order);
          if (!stockResult.ok) {
            return sendJson(response, 409, {
              error: "Estoque insuficiente para iniciar o preparo.",
              shortages: stockResult.shortages,
            });
          }
        }

        if (body.courierId) {
          const courier = state.couriers.find((candidate) => candidate.id === body.courierId);
          if (!courier) return sendJson(response, 422, { error: "Entregador não encontrado." });
          order.courierId = courier.id;
        }

        if (targetStatus === "em_entrega" && !order.courierId) {
          return sendJson(response, 422, {
            error: "Atribua um entregador antes de despachar o pedido.",
          });
        }

        order.status = targetStatus;
        await persist();
        return sendJson(response, 200, order);
      }

      const brandMatch = url.pathname.match(/^\/api\/brands\/([^/]+)$/);
      if (request.method === "PATCH" && brandMatch) {
        const brand = state.brands.find((candidate) => candidate.id === brandMatch[1]);
        if (!brand) return sendJson(response, 404, { error: "Marca não encontrada." });
        const body = await readJsonBody(request);
        if (typeof body.open === "boolean") brand.open = body.open;
        await persist();
        return sendJson(response, 200, brand);
      }

      const productMatch = url.pathname.match(/^\/api\/products\/([^/]+)$/);
      if (request.method === "PATCH" && productMatch) {
        const product = state.products.find((candidate) => candidate.id === productMatch[1]);
        if (!product) return sendJson(response, 404, { error: "Produto não encontrado." });
        const body = await readJsonBody(request);
        if (typeof body.available === "boolean") product.available = body.available;
        await persist();
        return sendJson(response, 200, product);
      }

      const ingredientAdjustMatch = url.pathname.match(/^\/api\/ingredients\/([^/]+)\/adjust$/);
      if (request.method === "POST" && ingredientAdjustMatch) {
        const ingredient = state.ingredients.find(
          (candidate) => candidate.id === ingredientAdjustMatch[1],
        );
        if (!ingredient) return sendJson(response, 404, { error: "Insumo não encontrado." });
        const body = await readJsonBody(request);
        const delta = Number(body.delta);
        if (!Number.isFinite(delta)) {
          return sendJson(response, 422, { error: "Informe um ajuste numérico válido." });
        }
        ingredient.quantity = Math.max(0, roundQuantity(ingredient.quantity + delta));
        await persist();
        return sendJson(response, 200, ingredient);
      }

      if (route === "GET /api/reports/summary") {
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
      return sendJson(response, status, {
        error: status === 500 ? "Erro interno do servidor." : error.message,
      });
    }
  });

  return { server, getState: () => state, resetState };
}

async function loadState(statePath) {
  try {
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.orders) && Array.isArray(parsed.brands)) {
      return parsed;
    }
  } catch {
    // Na primeira execução, ou se o arquivo local estiver inválido, usa a demonstração.
  }
  return createSeedState();
}

function buildOrder(state, draft) {
  const number = state.nextOrderNumber || 1001;
  const items = draft.items.map((item) => {
    const product = state.products.find((candidate) => candidate.id === item.productId);
    return {
      productId: product.id,
      name: product.name,
      quantity: item.quantity,
      unitPrice: product.price,
      station: product.station,
    };
  });

  return {
    id: `ped-${number}`,
    code: `#${number}`,
    brandId: draft.brandId,
    channel: draft.channel || "Site próprio",
    customer: draft.customer.trim(),
    neighborhood: draft.neighborhood.trim(),
    payment: draft.payment || "Pix",
    status: "recebido",
    createdAt: new Date().toISOString(),
    items,
    deliveryFee: Number(draft.deliveryFee || 0),
    discount: Number(draft.discount || 0),
    courierId: null,
    stockDeducted: false,
    notes: draft.notes?.trim() || "",
  };
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Corpo da requisição muito grande.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("JSON inválido.");
    error.statusCode = 400;
    throw error;
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function roundQuantity(value) {
  return Math.round(value * 1000) / 1000;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  const port = Number(process.env.PORT || 3333);
  const { server } = await createAppServer();
  server.listen(port, () => {
    console.log(`Painel Dark Kitchen API em http://localhost:${port}`);
    console.log(`Teste rápido: http://localhost:${port}/api/health`);
  });
}
