import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const { Pool } = pg;
const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const migrationsDir = path.join(rootDir, "migrations");

export function createPool({ databaseUrl, databaseSsl = false } = {}) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL é obrigatória para iniciar o servidor com PostgreSQL.");
  }
  return new Pool({
    connectionString: databaseUrl,
    ssl: databaseSsl ? { rejectUnauthorized: true } : undefined,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export async function withTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function runMigrations(pool, directory = migrationsDir) {
  const files = (await readdir(directory))
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort();

  const client = await pool.connect();
  try {
    // Evita duas instâncias aplicando migrações ao mesmo tempo.
    await client.query("SELECT pg_advisory_lock($1)", [741852963]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const applied = new Set(
      (await client.query("SELECT version FROM schema_migrations")).rows.map((row) => row.version),
    );

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(directory, file), "utf8");
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(version) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(`Falha na migração ${file}: ${error.message}`, { cause: error });
      }
    }
    return files;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [741852963]).catch(() => {});
    client.release();
  }
}
