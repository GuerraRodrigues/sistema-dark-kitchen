import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createAppServer } from "../server.mjs";

test("cria pedido e avança o fluxo pela API", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "dark-kitchen-"));
  const { server } = await createAppServer({ statePath: path.join(directory, "state.json") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.status, "ok");

  const createdResponse = await fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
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
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "preparando" }),
  });
  assert.equal(preparingResponse.status, 200);
  const preparing = await preparingResponse.json();
  assert.equal(preparing.stockDeducted, true);

  const invalidResponse = await fetch(`${baseUrl}/api/orders/${created.id}/status`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "entregue" }),
  });
  assert.equal(invalidResponse.status, 409);
});
