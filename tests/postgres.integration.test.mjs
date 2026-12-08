import assert from "node:assert/strict";
import test from "node:test";

import { createAppServer } from "../server.mjs";
import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db.js";
import { PostgresRepository } from "../src/postgres-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || "";
const databaseName = (() => {
  try {
    return new URL(testDatabaseUrl).pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();

test(
  "integração PostgreSQL: migra, semeia, autentica, cria pedido e baixa estoque",
  { skip: !testDatabaseUrl && "Defina TEST_DATABASE_URL para um banco isolado de teste." },
  async (t) => {
    assert.match(
      databaseName,
      /test/i,
      "TEST_DATABASE_URL deve apontar para um banco cujo nome contenha 'test'.",
    );

    const pool = createPool({ databaseUrl: testDatabaseUrl });
    const repository = new PostgresRepository(pool);
    t.after(async () => {
      await pool.end().catch(() => {});
    });

    const config = {
      ...loadConfig({ NODE_ENV: "test" }),
      cookieSecure: false,
    };
    const { server } = await createAppServer({
      repository,
      config,
      seedDemo: true,
      admin: {
        name: "Admin Integração",
        email: "admin-integration@example.com",
        password: "senha-admin-integracao",
      },
      allowDemoReset: true,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "admin-integration@example.com",
        password: "senha-admin-integracao",
      }),
    }).then((response) => response.json());
    assert.ok(login.token);
    const headers = {
      authorization: `Bearer ${login.token}`,
      "content-type": "application/json",
    };

    const reset = await fetch(`${baseUrl}/api/reset`, { method: "POST", headers });
    assert.equal(reset.status, 200);

    const before = await fetch(`${baseUrl}/api/state`, { headers }).then((response) =>
      response.json(),
    );
    const riceBefore = before.ingredients.find((item) => item.id === "ing-arroz").quantity;

    const created = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        brandId: "marca-brasa",
        channel: "WhatsApp",
        customer: "Cliente Integração",
        neighborhood: "Centro",
        payment: "Pix",
        deliveryFee: 5.9,
        items: [{ productId: "prod-bowl-frango", quantity: 1 }],
      }),
    }).then(async (response) => {
      assert.equal(response.status, 201);
      return response.json();
    });

    const preparing = await fetch(`${baseUrl}/api/orders/${created.id}/status`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "preparando" }),
    }).then(async (response) => {
      assert.equal(response.status, 200);
      return response.json();
    });
    assert.equal(preparing.stockDeducted, true);

    const after = await fetch(`${baseUrl}/api/state`, { headers }).then((response) =>
      response.json(),
    );
    const riceAfter = after.ingredients.find((item) => item.id === "ing-arroz").quantity;
    assert.ok(riceAfter < riceBefore);
  },
);
