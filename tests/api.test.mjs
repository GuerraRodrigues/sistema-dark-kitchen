import assert from "node:assert/strict";
import test from "node:test";

import { createAppServer } from "../server.mjs";
import { loadConfig } from "../src/config.js";
import { MemoryRepository } from "../src/memory-repository.js";

const users = [
  {
    name: "Admin Teste",
    email: "admin@example.com",
    password: "senha-admin-teste",
    role: "admin",
  },
  {
    name: "Operador Teste",
    email: "operator@example.com",
    password: "senha-operator-teste",
    role: "operator",
  },
  {
    name: "Viewer Teste",
    email: "viewer@example.com",
    password: "senha-viewer-teste",
    role: "viewer",
  },
];

async function startTestServer(t) {
  const repository = new MemoryRepository({ users });
  const config = {
    ...loadConfig({ NODE_ENV: "test" }),
    cookieSecure: false,
    loginMaxAttempts: 5,
    loginWindowMinutes: 15,
  };
  const { server } = await createAppServer({
    repository,
    config,
    seedDemo: false,
    admin: null,
    allowDemoReset: true,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function login(baseUrl, email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return { response, body: await response.json() };
}

function authHeaders(token) {
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

test("health é público e rotas operacionais exigem login", async (t) => {
  const baseUrl = await startTestServer(t);

  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.status, "ok");
  assert.equal(health.database, "ok");

  const state = await fetch(`${baseUrl}/api/state`);
  assert.equal(state.status, 401);

  const wrong = await login(baseUrl, "admin@example.com", "senha-errada");
  assert.equal(wrong.response.status, 401);
  assert.equal(wrong.body.error, "E-mail ou senha inválidos.");
});

test("login emite cookie HttpOnly e token Bearer; logout revoga a sessão", async (t) => {
  const baseUrl = await startTestServer(t);
  const { response, body } = await login(baseUrl, "admin@example.com", "senha-admin-teste");

  assert.equal(response.status, 200);
  assert.equal(body.user.role, "admin");
  assert.ok(body.token);
  assert.match(response.headers.get("set-cookie"), /dk_session=/);
  assert.match(response.headers.get("set-cookie"), /HttpOnly/);
  assert.match(response.headers.get("set-cookie"), /SameSite=Lax/);

  const me = await fetch(`${baseUrl}/api/auth/me`, {
    headers: authHeaders(body.token),
  }).then((result) => result.json());
  assert.equal(me.user.email, "admin@example.com");

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: authHeaders(body.token),
  });
  assert.equal(logout.status, 200);

  const afterLogout = await fetch(`${baseUrl}/api/auth/me`, {
    headers: authHeaders(body.token),
  });
  assert.equal(afterLogout.status, 401);
});

test("viewer lê, operator opera pedidos/estoque e admin gerencia marca/reset/usuários", async (t) => {
  const baseUrl = await startTestServer(t);
  const viewer = (await login(baseUrl, "viewer@example.com", "senha-viewer-teste")).body;
  const operator = (await login(baseUrl, "operator@example.com", "senha-operator-teste")).body;
  const admin = (await login(baseUrl, "admin@example.com", "senha-admin-teste")).body;

  const viewerState = await fetch(`${baseUrl}/api/state`, {
    headers: authHeaders(viewer.token),
  });
  assert.equal(viewerState.status, 200);

  const viewerCreate = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: authHeaders(viewer.token),
    body: JSON.stringify({
      brandId: "marca-brasa",
      customer: "Cliente Teste",
      neighborhood: "Centro",
      items: [{ productId: "prod-bowl-frango", quantity: 1 }],
    }),
  });
  assert.equal(viewerCreate.status, 403);

  const createdResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: authHeaders(operator.token),
    body: JSON.stringify({
      brandId: "marca-brasa",
      channel: "WhatsApp",
      customer: "Cliente Teste",
      neighborhood: "Centro",
      payment: "Pix",
      deliveryFee: 5.9,
      items: [{ productId: "prod-bowl-frango", quantity: 1 }],
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.equal(created.status, "recebido");

  const preparingResponse = await fetch(`${baseUrl}/api/orders/${created.id}/status`, {
    method: "PATCH",
    headers: authHeaders(operator.token),
    body: JSON.stringify({ status: "preparando" }),
  });
  assert.equal(preparingResponse.status, 200);
  assert.equal((await preparingResponse.json()).stockDeducted, true);

  const invalidResponse = await fetch(`${baseUrl}/api/orders/${created.id}/status`, {
    method: "PATCH",
    headers: authHeaders(operator.token),
    body: JSON.stringify({ status: "entregue" }),
  });
  assert.equal(invalidResponse.status, 409);

  const operatorBrand = await fetch(`${baseUrl}/api/brands/marca-brasa`, {
    method: "PATCH",
    headers: authHeaders(operator.token),
    body: JSON.stringify({ open: false }),
  });
  assert.equal(operatorBrand.status, 403);

  const adminBrand = await fetch(`${baseUrl}/api/brands/marca-brasa`, {
    method: "PATCH",
    headers: authHeaders(admin.token),
    body: JSON.stringify({ open: false }),
  });
  assert.equal(adminBrand.status, 200);
  assert.equal((await adminBrand.json()).open, false);

  const operatorReset = await fetch(`${baseUrl}/api/reset`, {
    method: "POST",
    headers: authHeaders(operator.token),
  });
  assert.equal(operatorReset.status, 403);

  const createdUser = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers: authHeaders(admin.token),
    body: JSON.stringify({
      name: "Novo Operador",
      email: "novo@example.com",
      password: "senha-novo-operador",
      role: "operator",
    }),
  });
  assert.equal(createdUser.status, 201);
  assert.equal((await createdUser.json()).role, "operator");

  const adminReset = await fetch(`${baseUrl}/api/reset`, {
    method: "POST",
    headers: authHeaders(admin.token),
  });
  assert.equal(adminReset.status, 200);
});
