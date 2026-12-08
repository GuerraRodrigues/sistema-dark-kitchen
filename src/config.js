function boolFromEnv(value, fallback = false) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "sim"].includes(String(value).trim().toLowerCase());
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase() || "";
  const adminPassword = env.ADMIN_PASSWORD || "";
  const adminName = env.ADMIN_NAME?.trim() || "Administrador";

  return {
    nodeEnv,
    isProduction: nodeEnv === "production",
    host: env.HOST || "0.0.0.0",
    port: positiveNumber(env.PORT, 3333),
    databaseUrl: env.DATABASE_URL || "",
    databaseSsl: boolFromEnv(env.DATABASE_SSL, false),
    seedDemo: boolFromEnv(env.SEED_DEMO, true),
    allowDemoReset: boolFromEnv(env.ALLOW_DEMO_RESET, nodeEnv !== "production"),
    sessionTtlHours: positiveNumber(env.SESSION_TTL_HOURS, 12),
    cookieSecure: boolFromEnv(env.COOKIE_SECURE, nodeEnv === "production"),
    corsOrigins: (env.CORS_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    loginMaxAttempts: positiveNumber(env.LOGIN_MAX_ATTEMPTS, 5),
    loginWindowMinutes: positiveNumber(env.LOGIN_WINDOW_MINUTES, 15),
    admin:
      adminEmail || adminPassword
        ? { email: adminEmail, password: adminPassword, name: adminName }
        : null,
  };
}

export function validateAdminConfig(admin, { required = false } = {}) {
  if (!admin) {
    if (required) {
      throw new Error(
        "Nenhum usuário existe e ADMIN_EMAIL/ADMIN_PASSWORD não foram definidos. Defina-os para criar o primeiro administrador; não há senha padrão.",
      );
    }
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email || "")) {
    throw new Error("ADMIN_EMAIL inválido.");
  }
  if (!admin.password || admin.password.length < 12) {
    throw new Error("ADMIN_PASSWORD deve ter pelo menos 12 caracteres.");
  }
  if (
    ["troque-esta-senha-com-12-ou-mais-caracteres", "change-this-password"].includes(
      admin.password,
    )
  ) {
    throw new Error("Troque a senha de exemplo de ADMIN_PASSWORD antes de iniciar.");
  }
}
