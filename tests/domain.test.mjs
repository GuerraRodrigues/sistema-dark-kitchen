import assert from "node:assert/strict";
import test from "node:test";

import { createSeedState } from "../src/data.js";
import {
  calculateMetrics,
  canTransition,
  deductStockForOrder,
  orderTotal,
  validateNewOrder,
} from "../src/domain.js";

test("calcula o total com taxa de entrega e desconto", () => {
  const state = createSeedState(new Date("2026-12-07T12:00:00Z"));
  const order = state.orders.find((candidate) => candidate.id === "ped-1003");
  assert.equal(orderTotal(order), 73.8);
});

test("permite apenas transições válidas do fluxo de delivery", () => {
  assert.equal(canTransition("recebido", "preparando"), true);
  assert.equal(canTransition("recebido", "entregue"), false);
  assert.equal(canTransition("em_entrega", "entregue"), true);
  assert.equal(canTransition("entregue", "preparando"), false);
});

test("baixa o estoque uma única vez ao iniciar o preparo", () => {
  const state = createSeedState(new Date("2026-12-07T12:00:00Z"));
  const order = state.orders.find((candidate) => candidate.id === "ped-1001");
  const riceBefore = state.ingredients.find((item) => item.id === "ing-arroz").quantity;

  const first = deductStockForOrder(state, order);
  const riceAfterFirst = state.ingredients.find((item) => item.id === "ing-arroz").quantity;
  const second = deductStockForOrder(state, order);
  const riceAfterSecond = state.ingredients.find((item) => item.id === "ing-arroz").quantity;

  assert.equal(first.ok, true);
  assert.equal(second.alreadyDeducted, true);
  assert.ok(riceAfterFirst < riceBefore);
  assert.equal(riceAfterSecond, riceAfterFirst);
});

test("impede pedido em marca pausada ou com item de outra marca", () => {
  const state = createSeedState(new Date("2026-12-07T12:00:00Z"));
  const errors = validateNewOrder(state, {
    brandId: "marca-massa",
    customer: "Cliente Teste",
    neighborhood: "Centro",
    items: [{ productId: "prod-bowl-frango", quantity: 1 }],
  });

  assert.ok(errors.some((error) => error.includes("pausada")));
  assert.ok(errors.some((error) => error.includes("outra marca")));
});

test("resume métricas sem contar pedidos cancelados", () => {
  const state = createSeedState(new Date("2026-12-07T12:00:00Z"));
  state.orders[0].status = "cancelado";
  const metrics = calculateMetrics(state);
  assert.equal(metrics.totalOrders, state.orders.length - 1);
  assert.ok(metrics.revenue > 0);
  assert.ok(metrics.averageTicket > 0);
});
