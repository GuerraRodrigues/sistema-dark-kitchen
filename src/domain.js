// Regras de negócio originais do Painel Dark Kitchen.
// Este módulo não depende do navegador e pode ser testado isoladamente.

export const ORDER_STATUSES = [
  "recebido",
  "preparando",
  "pronto",
  "em_entrega",
  "entregue",
  "cancelado",
];

export const STATUS_LABELS = {
  recebido: "Recebido",
  preparando: "Preparando",
  pronto: "Pronto",
  em_entrega: "Em entrega",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const TRANSITIONS = {
  recebido: ["preparando", "cancelado"],
  preparando: ["pronto", "cancelado"],
  pronto: ["em_entrega", "cancelado"],
  em_entrega: ["entregue"],
  entregue: [],
  cancelado: [],
};

export function canTransition(from, to) {
  return Boolean(TRANSITIONS[from]?.includes(to));
}

export function nextStatus(status) {
  const flow = ["recebido", "preparando", "pronto", "em_entrega", "entregue"];
  const index = flow.indexOf(status);
  return index >= 0 && index < flow.length - 1 ? flow[index + 1] : null;
}

export function orderSubtotal(order) {
  return roundMoney(
    order.items.reduce(
      (sum, item) => sum + Number(item.unitPrice) * Number(item.quantity),
      0,
    ),
  );
}

export function orderTotal(order) {
  return roundMoney(
    Math.max(
      0,
      orderSubtotal(order) + Number(order.deliveryFee || 0) - Number(order.discount || 0),
    ),
  );
}

export function isActiveOrder(order) {
  return ["recebido", "preparando", "pronto", "em_entrega"].includes(order.status);
}

export function lowStockIngredients(state) {
  return state.ingredients.filter((ingredient) => ingredient.quantity <= ingredient.minimum);
}

export function requiredIngredients(state, order) {
  const totals = new Map();
  for (const item of order.items) {
    const product = state.products.find((candidate) => candidate.id === item.productId);
    if (!product) continue;
    for (const recipeItem of product.ingredients || []) {
      const current = totals.get(recipeItem.ingredientId) || 0;
      totals.set(recipeItem.ingredientId, current + recipeItem.quantity * item.quantity);
    }
  }
  return totals;
}

export function deductStockForOrder(state, order) {
  if (order.stockDeducted) {
    return { ok: true, shortages: [], alreadyDeducted: true };
  }

  const required = requiredIngredients(state, order);
  const shortages = [];

  for (const [ingredientId, quantity] of required.entries()) {
    const ingredient = state.ingredients.find((candidate) => candidate.id === ingredientId);
    if (!ingredient || ingredient.quantity < quantity) {
      shortages.push({
        ingredientId,
        name: ingredient?.name || ingredientId,
        needed: quantity,
        available: ingredient?.quantity || 0,
        unit: ingredient?.unit || "",
      });
    }
  }

  if (shortages.length > 0) {
    return { ok: false, shortages, alreadyDeducted: false };
  }

  for (const [ingredientId, quantity] of required.entries()) {
    const ingredient = state.ingredients.find((candidate) => candidate.id === ingredientId);
    ingredient.quantity = roundQuantity(ingredient.quantity - quantity);
  }
  order.stockDeducted = true;
  return { ok: true, shortages: [], alreadyDeducted: false };
}

export function validateNewOrder(state, draft) {
  const errors = [];
  const brand = state.brands.find((candidate) => candidate.id === draft.brandId);

  if (!brand) errors.push("Selecione uma marca virtual.");
  if (brand && !brand.open) errors.push("A marca selecionada está pausada.");
  if (!draft.customer?.trim()) errors.push("Informe o nome do cliente.");
  if (!draft.neighborhood?.trim()) errors.push("Informe o bairro de entrega.");
  if (!Array.isArray(draft.items) || draft.items.length === 0) {
    errors.push("Adicione pelo menos um item ao pedido.");
  }

  for (const item of draft.items || []) {
    const product = state.products.find((candidate) => candidate.id === item.productId);
    if (!product) errors.push("Um dos itens não existe mais no cardápio.");
    else if (!product.available) errors.push(`${product.name} está indisponível.`);
    else if (product.brandId !== draft.brandId) {
      errors.push(`${product.name} pertence a outra marca virtual.`);
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      errors.push("A quantidade de cada item deve ser um número inteiro positivo.");
    }
  }

  return [...new Set(errors)];
}

export function calculateMetrics(state) {
  const validOrders = state.orders.filter((order) => order.status !== "cancelado");
  const revenue = validOrders.reduce((sum, order) => sum + orderTotal(order), 0);
  const activeOrders = state.orders.filter(isActiveOrder).length;
  const deliveredOrders = state.orders.filter((order) => order.status === "entregue").length;
  const averageTicket = validOrders.length ? revenue / validOrders.length : 0;

  return {
    revenue,
    activeOrders,
    deliveredOrders,
    totalOrders: validOrders.length,
    averageTicket,
    lowStockCount: lowStockIngredients(state).length,
  };
}

export function salesBy(state, key) {
  const totals = new Map();
  for (const order of state.orders) {
    if (order.status === "cancelado") continue;
    const label = key === "brandId"
      ? state.brands.find((brand) => brand.id === order.brandId)?.name || "Marca removida"
      : order[key];
    const current = totals.get(label) || { label, orders: 0, revenue: 0 };
    current.orders += 1;
    current.revenue += orderTotal(order);
    totals.set(label, current);
  }
  return [...totals.values()].sort((a, b) => b.revenue - a.revenue);
}

export function topProducts(state, limit = 5) {
  const totals = new Map();
  for (const order of state.orders) {
    if (order.status === "cancelado") continue;
    for (const item of order.items) {
      const current = totals.get(item.name) || { name: item.name, quantity: 0, revenue: 0 };
      current.quantity += item.quantity;
      current.revenue += item.quantity * item.unitPrice;
      totals.set(item.name, current);
    }
  }
  return [...totals.values()]
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, limit);
}

export function estimatedPrepMinutes(order, products) {
  const itemTimes = order.items.map((item) => {
    const product = products.find((candidate) => candidate.id === item.productId);
    return product?.prepMinutes || 15;
  });
  return itemTimes.length ? Math.max(...itemTimes) : 15;
}

function roundQuantity(value) {
  return Math.round(value * 1000) / 1000;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
