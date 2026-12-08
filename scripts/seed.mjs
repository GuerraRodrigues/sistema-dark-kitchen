import { loadConfig } from "../src/config.js";
import { createPool, runMigrations } from "../src/db.js";
import { PostgresRepository } from "../src/postgres-repository.js";

const config = loadConfig();
const pool = createPool(config);
const repository = new PostgresRepository(pool);
try {
  await runMigrations(pool);
  const seeded = await repository.seedDemoIfEmpty();
  await repository.ensureAdmin(config.admin);
  console.log(
    seeded
      ? "Seed fictício inserido porque as tabelas operacionais estavam vazias."
      : "Seed não inserido: já existem dados operacionais.",
  );
} finally {
  await pool.end();
}
