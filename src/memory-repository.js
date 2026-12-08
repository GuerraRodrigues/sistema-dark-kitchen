import { randomUUID } from "node:crypto";

import { hashPassword, publicUser } from "./auth.js";
import { validateAdminConfig } from "./config.js";
import { createSeedState } from "./data.js";
import { canTransition, deductStockForOrder, validateNewOrder } from "./domain.js";
import { HttpError, ValidationError } from "./errors.js";

// Repositório apenas para testes automatizados. O servidor real usa PostgreSQL.
export class MemoryRepository {
  constructor({ state = createSeedState(), users = [] } = {}) {
    this.state = structuredClone(state);
    this.users = [];
    this.sessions = new Map();
    this.initialUsers = users;
  }

  async initialize({ admin = null } = {}) {
    for (const user of this.initialUsers) {
      if (!this.users.some((candidate) => candidate.email === user.email.toLowerCase())) {
        await this.createUser(user);
      }
    }
    await this.ensureAdmin(admin);
  }

  async health() {
    return true;
  }

  async close() {}

  async countUsers() {
    return this.users.length;
  }

  async ensureAdmin(admin) {
    validateAdminConfig(admin, { required: this.users.length === 0 });
    if (!admin) return null;
    const existing = await this.findUserByEmail(admin.email);
    if (existing) return publicUser(existing);
    return this.createUser({ ...admin, role: "admin" });
  }

  async createUser({ name, email, password, role }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (this.users.some((user) => user.email === normalizedEmail)) {
      throw new HttpError(409, "Já existe um usuário com este e-mail.");
    }
    const user = {
      id: randomUUID(),
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash: await hashPassword(password),
      role,
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.users.push(user);
    return publicUser(user);
  }

  async listUsers() {
    return this.users.map(publicUser);
  }

  async findUserByEmail(email) {
    return (
      this.users.find((user) => user.email === String(email || "").trim().toLowerCase()) || null
    );
  }

  async createSession(userId, tokenHash, expiresAt) {
    this.sessions.set(tokenHash, { tokenHash, userId, expiresAt, revokedAt: null });
  }

  async findSession(tokenHash) {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    const user = this.users.find((candidate) => candidate.id === session.userId);
    return user ? { ...session, user } : null;
  }

  async revokeSession(tokenHash) {
    const session = this.sessions.get(tokenHash);
    if (session) session.revokedAt = new Date().toISOString();
  }

  async seedDemoIfEmpty() {
    return false;
  }

  async resetDemo() {
    this.state = createSeedState();
    return this.getState();
  }

  async getState() {
    return structuredClone(this.state);
  }

  async listOrders(status = null) {
    const orders = structuredClone(this.state.orders);
    return status ? orders.filter((order) => order.status === status) : orders;
  }

  async createOrder(draft) {
    const errors = validateNewOrder(this.state, draft);
    if (errors.length) throw new ValidationError(errors);
    const number = this.state.nextOrderNumber || 1001;
    const items = draft.items.map((item) => {
      const product = this.state.products.find((candidate) => candidate.id === item.productId);
      return {
        productId: product.id,
        name: product.name,
        quantity: item.quantity,
        unitPrice: product.price,
        station: product.station,
      };
    });
    const order = {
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
    this.state.orders.unshift(order);
    this.state.nextOrderNumber = number + 1;
    return structuredClone(order);
  }

  async updateOrderStatus(orderId, body) {
    const order = this.state.orders.find((candidate) => candidate.id === orderId);
    if (!order) throw new HttpError(404, "Pedido não encontrado.");
    if (!canTransition(order.status, body.status)) {
      throw new HttpError(
        409,
        `Não é possível mover o pedido de ${order.status} para ${body.status}.`,
      );
    }
    if (body.courierId && !this.state.couriers.some((courier) => courier.id === body.courierId)) {
      throw new HttpError(422, "Entregador não encontrado.");
    }
    const courierId = body.courierId || order.courierId;
    if (body.status === "em_entrega" && !courierId) {
      throw new HttpError(422, "Atribua um entregador antes de despachar o pedido.");
    }
    if (body.status === "preparando") {
      const result = deductStockForOrder(this.state, order);
      if (!result.ok) {
        throw new HttpError(409, "Estoque insuficiente para iniciar o preparo.", {
          shortages: result.shortages,
        });
      }
    }
    order.courierId = courierId;
    order.status = body.status;
    return structuredClone(order);
  }

  async updateBrand(id, open) {
    const brand = this.state.brands.find((candidate) => candidate.id === id);
    if (!brand) throw new HttpError(404, "Marca não encontrada.");
    brand.open = open;
    return structuredClone(brand);
  }

  async updateProduct(id, available) {
    const product = this.state.products.find((candidate) => candidate.id === id);
    if (!product) throw new HttpError(404, "Produto não encontrado.");
    product.available = available;
    return structuredClone(product);
  }

  async adjustIngredient(id, delta) {
    const ingredient = this.state.ingredients.find((candidate) => candidate.id === id);
    if (!ingredient) throw new HttpError(404, "Insumo não encontrado.");
    ingredient.quantity = Math.max(0, Math.round((ingredient.quantity + delta) * 1000) / 1000);
    return structuredClone(ingredient);
  }
}
