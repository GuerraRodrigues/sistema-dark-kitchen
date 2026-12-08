import { loadConfig } from "../src/config.js";
import { createPool, runMigrations } from "../src/db.js";

const config = loadConfig();
const pool = createPool(config);
try {
  const files = await runMigrations(pool);
  console.log(`Migrações aplicadas/verificadas: ${files.join(", ")}`);
} finally {
  await pool.end();
}
