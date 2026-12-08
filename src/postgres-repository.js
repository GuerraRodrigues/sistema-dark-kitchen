import { randomUUID } from "node:crypto";

import { hashPassword, publicUser } from "./auth.js";
import { validateAdminConfig } from "./config.js";
import { createSeedState } from "./data.js";
import { runMigrations, withTransaction } from "./db.js";
import { canTransition, validateNewOrder } from "./domain.js";
import { HttpError, ValidationError } from "./errors.js";

function number(value) {
  return Number(value || 0);
}

function iso(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function mapBrand(row) {
  return { id: row.id, name: row.name, cuisine: row.cuisine, open: row.open };
}

function mapIngredient(row) {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    quantity: number(row.quantity),
    minimum: number(row.minimum),
  };
}

function mapCourier(row) {
  return { id: row.id, name: row.name, vehicle: row.vehicle, status: row.status };
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

export class PostgresRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async initialize({ seedDemo = true, admin = null } = {}) {
    await runMigrations(this.pool);
    if (seedDemo) await this.seedDemoIfEmpty();
    await this.ensureAdmin(admin);
  }

  async health() {
    await this.pool.query("SELECT 1");
    return true;
  }

  async close() {
    await this.pool.end();
  }

  async countUsers() {
    const result = await this.pool.query("SELECT count(*)::int AS total FROM users");
    return result.rows[0].total;
  }

  async ensureAdmin(admin) {
    const total = await this.countUsers();
    validateAdminConfig(admin, { required: total === 0 });
    if (!admin) return null;

    const existing = await this.findUserByEmail(admin.email);
    if (existing) return publicUser(existing);

    return this.createUser({
      name: admin.name || "Administrador",
      email: admin.email,
      password: admin.password,
      role: "admin",
    });
  }

  async createUser({ name, email, password, role }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const passwordHash = await hashPassword(password);
    try {
      const result = await this.pool.query(
        `INSERT INTO users (id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [randomUUID(), String(name).trim(), normalizedEmail, passwordHash, role],
      );
      return publicUser(mapUser(result.rows[0]));
    } catch (error) {
      if (error.code === "23505") {
        throw new HttpError(409, "Já existe um usuário com este e-mail.");
      }
      throw error;
    }
  }

  async listUsers() {
    const result = await this.pool.query(
      "SELECT * FROM users ORDER BY created_at ASC, email ASC",
    );
    return result.rows.map((row) => publicUser(mapUser(row)));
  }

  async findUserByEmail(email) {
    const result = await this.pool.query(
      "SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1",
      [String(email || "").trim()],
    );
    return mapUser(result.rows[0]);
  }

  async createSession(userId, tokenHash, expiresAt) {
    await this.pool.query(
      "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [tokenHash, userId, expiresAt],
    );
  }

  async findSession(tokenHash) {
    const result = await this.pool.query(
      `SELECT s.token_hash, s.expires_at, s.revoked_at,
              u.id, u.name, u.email, u.password_hash, u.role, u.active, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      tokenHash: row.token_hash,
      expiresAt: iso(row.expires_at),
      revokedAt: row.revoked_at ? iso(row.revoked_at) : null,
      user: mapUser(row),
    };
  }

  async revokeSession(tokenHash) {
    await this.pool.query(
      "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
      [tokenHash],
    );
  }

  async seedDemoIfEmpty() {
    return withTransaction(this.pool, async (client) => {
      const result = await client.query("SELECT count(*)::int AS total FROM brands");
      if (result.rows[0].total > 0) return false;
      await insertSeedState(client, createSeedState());
      return true;
    });
  }

  async resetDemo() {
    return withTransaction(this.pool, async (client) => {
      await client.query("DELETE FROM order_items");
      await client.query("DELETE FROM orders");
      await client.query("DELETE FROM product_ingredients");
      await client.query("DELETE FROM products");
      await client.query("DELETE FROM ingredients");
      await client.query("DELETE FROM couriers");
      await client.query("DELETE FROM brands");
      await insertSeedState(client, createSeedState());
      return this.getState(client);
    });
  }

  async getState(client = this.pool) {
    // Consultas sequenciais: quando client é uma conexão transacional,
    // ela não deve receber várias consultas simultâneas.
    const brands = await client.query("SELECT * FROM brands ORDER BY name ASC");
    const ingredients = await client.query("SELECT * FROM ingredients ORDER BY name ASC");
    const products = await client.query("SELECT * FROM products ORDER BY name ASC");
    const recipes = await client.query(
      "SELECT product_id, ingredient_id, quantity FROM product_ingredients ORDER BY product_id, ingredient_id",
    );
    const couriers = await client.query("SELECT * FROM couriers ORDER BY name ASC");
    const orders = await client.query("SELECT * FROM orders ORDER BY created_at DESC, number DESC");
    const items = await client.query("SELECT * FROM order_items ORDER BY order_id, position, id");
    const sequence = await client.query("SELECT last_value, is_called FROM order_number_seq");

    const recipeByProduct = new Map();
    for (const row of recipes.rows) {
      const list = recipeByProduct.get(row.product_id) || [];
      list.push({ ingredientId: row.ingredient_id, quantity: number(row.quantity) });
      recipeByProduct.set(row.product_id, list);
    }

    const itemsByOrder = new Map();
    for (const row of items.rows) {
      const list = itemsByOrder.get(row.order_id) || [];
      list.push({
        productId: row.product_id,
        name: row.name,
        quantity: row.quantity,
        unitPrice: number(row.unit_price),
        station: row.station,
      });
      itemsByOrder.set(row.order_id, list);
    }

    const lastValue = Number(sequence.rows[0]?.last_value || 1000);
    const nextOrderNumber = sequence.rows[0]?.is_called ? lastValue + 1 : lastValue;

    return {
      brands: brands.rows.map(mapBrand),
      ingredients: ingredients.rows.map(mapIngredient),
      products: products.rows.map((row) => ({
        id: row.id,
        brandId: row.brand_id,
        name: row.name,
        description: row.description,
        price: number(row.price),
        station: row.station,
        prepMinutes: row.prep_minutes,
        available: row.available,
        ingredients: recipeByProduct.get(row.id) || [],
      })),
      couriers: couriers.rows.map(mapCourier),
      orders: orders.rows.map((row) => mapOrder(row, itemsByOrder.get(row.id) || [])),
      nextOrderNumber,
    };
  }

  async listOrders(status = null) {
    const state = await this.getState();
    return status ? state.orders.filter((order) => order.status === status) : state.orders;
  }

  async createOrder(draft) {
    return withTransaction(this.pool, async (client) => {
      const brandResult = await client.query("SELECT * FROM brands WHERE id = $1 FOR UPDATE", [
        draft.brandId,
      ]);
      const productIds = [...new Set((draft.items || []).map((item) => item.productId))];
      const productResult = productIds.length
        ? await client.query("SELECT * FROM products WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE", [
            productIds,
          ])
        : { rows: [] };

      const state = {
        brands: brandResult.rows.map(mapBrand),
        products: productResult.rows.map((row) => ({
          id: row.id,
          brandId: row.brand_id,
          name: row.name,
          price: number(row.price),
          station: row.station,
          available: row.available,
          ingredients: [],
        })),
      };
      const errors = validateNewOrder(state, draft);
      if (errors.length) throw new ValidationError(errors);

      const numberResult = await client.query("SELECT nextval('order_number_seq') AS number");
      const orderNumber = Number(numberResult.rows[0].number);
      const orderId = `ped-${orderNumber}`;
      const productById = new Map(state.products.map((product) => [product.id, product]));

      const inserted = await client.query(
        `INSERT INTO orders (
           id, number, code, brand_id, channel, customer, neighborhood, payment,
           status, delivery_fee, discount, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'recebido',$9,$10,$11)
         RETURNING *`,
        [
          orderId,
          orderNumber,
          `#${orderNumber}`,
          draft.brandId,
          draft.channel || "Site próprio",
          draft.customer.trim(),
          draft.neighborhood.trim(),
          draft.payment || "Pix",
          number(draft.deliveryFee),
          number(draft.discount),
          draft.notes?.trim() || "",
        ],
      );

      const items = [];
      for (const [position, item] of draft.items.entries()) {
        const product = productById.get(item.productId);
        await client.query(
          `INSERT INTO order_items
             (order_id, product_id, name, station, unit_price, quantity, position)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [orderId, product.id, product.name, product.station, product.price, item.quantity, position],
        );
        items.push({
          productId: product.id,
          name: product.name,
          quantity: item.quantity,
          unitPrice: product.price,
          station: product.station,
        });
      }
      return mapOrder(inserted.rows[0], items);
    });
  }

  async updateOrderStatus(orderId, body) {
    return withTransaction(this.pool, async (client) => {
      const orderResult = await client.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [
        orderId,
      ]);
      const order = orderResult.rows[0];
      if (!order) throw new HttpError(404, "Pedido não encontrado.");

      const targetStatus = body.status;
      if (!canTransition(order.status, targetStatus)) {
        throw new HttpError(
          409,
          `Não é possível mover o pedido de ${order.status} para ${targetStatus}.`,
        );
      }

      let courierId = order.courier_id;
      if (body.courierId) {
        const courier = await client.query("SELECT id FROM couriers WHERE id = $1", [
          body.courierId,
        ]);
        if (!courier.rows[0]) throw new HttpError(422, "Entregador não encontrado.");
        courierId = body.courierId;
      }
      if (targetStatus === "em_entrega" && !courierId) {
        throw new HttpError(422, "Atribua um entregador antes de despachar o pedido.");
      }

      let stockDeducted = order.stock_deducted;
      if (targetStatus === "preparando" && !stockDeducted) {
        const requiredResult = await client.query(
          `SELECT pi.ingredient_id, SUM(pi.quantity * oi.quantity) AS quantity
             FROM order_items oi
             JOIN product_ingredients pi ON pi.product_id = oi.product_id
            WHERE oi.order_id = $1
            GROUP BY pi.ingredient_id
            ORDER BY pi.ingredient_id`,
          [orderId],
        );
        const required = requiredResult.rows;
        const ingredientIds = required.map((row) => row.ingredient_id);
        const ingredientResult = ingredientIds.length
          ? await client.query(
              "SELECT * FROM ingredients WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE",
              [ingredientIds],
            )
          : { rows: [] };
        const ingredientById = new Map(ingredientResult.rows.map((row) => [row.id, row]));
        const shortages = [];
        for (const row of required) {
          const ingredient = ingredientById.get(row.ingredient_id);
          const needed = number(row.quantity);
          const available = ingredient ? number(ingredient.quantity) : 0;
          if (!ingredient || available < needed) {
            shortages.push({
              ingredientId: row.ingredient_id,
              name: ingredient?.name || row.ingredient_id,
              needed,
              available,
              unit: ingredient?.unit || "",
            });
          }
        }
        if (shortages.length) {
          throw new HttpError(409, "Estoque insuficiente para iniciar o preparo.", { shortages });
        }
        for (const row of required) {
          await client.query(
            `UPDATE ingredients
                SET quantity = quantity - $2, updated_at = now()
              WHERE id = $1`,
            [row.ingredient_id, number(row.quantity)],
          );
        }
        stockDeducted = true;
      }

      const updated = await client.query(
        `UPDATE orders
            SET status = $2, courier_id = $3, stock_deducted = $4, updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [orderId, targetStatus, courierId, stockDeducted],
      );
      const items = await client.query(
        "SELECT * FROM order_items WHERE order_id = $1 ORDER BY position, id",
        [orderId],
      );
      return mapOrder(
        updated.rows[0],
        items.rows.map((row) => ({
          productId: row.product_id,
          name: row.name,
          quantity: row.quantity,
          unitPrice: number(row.unit_price),
          station: row.station,
        })),
      );
    });
  }

  async updateBrand(id, open) {
    const result = await this.pool.query(
      "UPDATE brands SET open = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [id, open],
    );
    if (!result.rows[0]) throw new HttpError(404, "Marca não encontrada.");
    return mapBrand(result.rows[0]);
  }

  async updateProduct(id, available) {
    const result = await this.pool.query(
      "UPDATE products SET available = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [id, available],
    );
    if (!result.rows[0]) throw new HttpError(404, "Produto não encontrado.");
    const row = result.rows[0];
    const recipe = await this.pool.query(
      "SELECT ingredient_id, quantity FROM product_ingredients WHERE product_id = $1 ORDER BY ingredient_id",
      [id],
    );
    return {
      id: row.id,
      brandId: row.brand_id,
      name: row.name,
      description: row.description,
      price: number(row.price),
      station: row.station,
      prepMinutes: row.prep_minutes,
      available: row.available,
      ingredients: recipe.rows.map((item) => ({
        ingredientId: item.ingredient_id,
        quantity: number(item.quantity),
      })),
    };
  }

  async adjustIngredient(id, delta) {
    return withTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE ingredients
            SET quantity = GREATEST(0, quantity + $2), updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [id, delta],
      );
      if (!result.rows[0]) throw new HttpError(404, "Insumo não encontrado.");
      return mapIngredient(result.rows[0]);
    });
  }
}

function mapOrder(row, items) {
  return {
    id: row.id,
    code: row.code,
    brandId: row.brand_id,
    channel: row.channel,
    customer: row.customer,
    neighborhood: row.neighborhood,
    payment: row.payment,
    status: row.status,
    createdAt: iso(row.created_at),
    items,
    deliveryFee: number(row.delivery_fee),
    discount: number(row.discount),
    courierId: row.courier_id,
    stockDeducted: row.stock_deducted,
    notes: row.notes,
  };
}

async function insertSeedState(client, state) {
  for (const brand of state.brands) {
    await client.query(
      "INSERT INTO brands (id, name, cuisine, open) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING",
      [brand.id, brand.name, brand.cuisine, brand.open],
    );
  }
  for (const ingredient of state.ingredients) {
    await client.query(
      `INSERT INTO ingredients (id, name, unit, quantity, minimum)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
      [ingredient.id, ingredient.name, ingredient.unit, ingredient.quantity, ingredient.minimum],
    );
  }
  for (const product of state.products) {
    await client.query(
      `INSERT INTO products
         (id, brand_id, name, description, price, station, prep_minutes, available)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
      [
        product.id,
        product.brandId,
        product.name,
        product.description,
        product.price,
        product.station,
        product.prepMinutes,
        product.available,
      ],
    );
    for (const recipeItem of product.ingredients) {
      await client.query(
        `INSERT INTO product_ingredients (product_id, ingredient_id, quantity)
         VALUES ($1,$2,$3) ON CONFLICT (product_id, ingredient_id) DO NOTHING`,
        [product.id, recipeItem.ingredientId, recipeItem.quantity],
      );
    }
  }
  for (const courier of state.couriers) {
    await client.query(
      "INSERT INTO couriers (id, name, vehicle, status) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING",
      [courier.id, courier.name, courier.vehicle, courier.status],
    );
  }

  let maxOrderNumber = 1000;
  for (const order of [...state.orders].reverse()) {
    const orderNumber = Number(order.id.replace("ped-", "")) || maxOrderNumber + 1;
    maxOrderNumber = Math.max(maxOrderNumber, orderNumber);
    await client.query(
      `INSERT INTO orders (
         id, number, code, brand_id, channel, customer, neighborhood, payment, status,
         delivery_fee, discount, courier_id, stock_deducted, notes, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO NOTHING`,
      [
        order.id,
        orderNumber,
        order.code,
        order.brandId,
        order.channel,
        order.customer,
        order.neighborhood,
        order.payment,
        order.status,
        order.deliveryFee,
        order.discount,
        order.courierId,
        order.stockDeducted,
        order.notes,
        order.createdAt,
      ],
    );
    for (const [position, item] of order.items.entries()) {
      await client.query(
        `INSERT INTO order_items
           (order_id, product_id, name, station, unit_price, quantity, position)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [order.id, item.productId, item.name, item.station, item.unitPrice, item.quantity, position],
      );
    }
  }
  await client.query("SELECT setval('order_number_seq', $1, true)", [maxOrderNumber]);
}
