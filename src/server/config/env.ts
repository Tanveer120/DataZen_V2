import "dotenv/config";
import fs from "node:fs";
import { z } from "zod";

const envBool = (defaultVal: boolean) =>
  z.preprocess((val) => {
    if (typeof val === "boolean") return val;
    if (typeof val === "string") {
      const lower = val.trim().toLowerCase();
      if (lower === "true" || lower === "1" || lower === "yes") return true;
      if (lower === "false" || lower === "0" || lower === "no" || lower === "") return false;
    }
    return val;
  }, z.boolean().default(defaultVal));

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_NAME: z.string().default("DataZen"),
  APP_TIMEZONE: z.string().default("Asia/Kolkata"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  LOG_DIR: z.string().default("./logs"),
  LOG_SQL: envBool(false),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default("0.0.0.0"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  TRUST_PROXY: envBool(false),
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(1000).default(20000),

  ORACLE_HOST: z.string().default("localhost"),
  ORACLE_PORT: z.coerce.number().int().min(1).max(65535).default(1521),
  ORACLE_SERVICE: z.string().default("XEPDB1"),
  ORACLE_USER: z.string().min(1),
  ORACLE_PASSWORD: z.string().min(1),
  ORACLE_CLIENT_MODE: z.enum(["thin", "thick"]).default("thin"),
  ORACLE_POOL_MIN: z.coerce.number().int().min(0).default(2),
  ORACLE_POOL_MAX: z.coerce.number().int().min(1).default(20),
  ORACLE_POOL_INCREMENT: z.coerce.number().int().min(1).default(1),
  ORACLE_POOL_TIMEOUT_SEC: z.coerce.number().int().min(1).default(120),
  ORACLE_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(100).default(15000),
  ORACLE_PING_INTERVAL_SEC: z.coerce.number().int().min(1).default(60),
  ORACLE_STMT_CACHE_SIZE: z.coerce.number().int().min(0).default(40),
  ORACLE_FETCH_ARRAY_SIZE: z.coerce.number().int().min(1).default(200),
  ORACLE_METADATA_RESERVE: z.coerce.number().int().min(1).default(5),

  LDAP_ENABLED: envBool(false),
  LDAP_URL: z.string().optional(),
  LDAP_ALLOW_PLAINTEXT: envBool(false),
  AD_TLS_CA_PATH: z.string().optional(),
  LDAP_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).default(5000),
  LDAP_OPERATION_TIMEOUT_MS: z.coerce.number().int().min(500).default(8000),
  LDAP_BIND_DN: z.string().optional(),
  LDAP_BIND_PASSWORD: z.string().optional(),
  LDAP_USER_SEARCH_BASE: z.string().optional(),
  LDAP_USER_FILTER: z.string().default("(objectClass=user)(objectCategory=person)"),
  LDAP_REQUIRE_ENTITLEMENT: envBool(true),

  SESSION_SECRET: z.string().min(64),
  SESSION_ACCESS_TTL_SEC: z.coerce.number().int().min(300).max(3600).default(900),
  SESSION_REFRESH_TTL_SEC: z.coerce.number().int().min(600).default(28800),
  SESSION_ABSOLUTE_TTL_SEC: z.coerce.number().int().min(600).default(43200),
  DOWNLOAD_TOKEN_SECRET: z.string().min(64),
  DOWNLOAD_TOKEN_TTL_SEC: z.coerce.number().int().min(10).default(60),

  DEFAULT_PAGE_SIZE: z.coerce.number().int().min(1).default(50),
  MAX_PAGE_SIZE: z.coerce.number().int().min(1).default(500),
  MAX_ROWS_GRID: z.coerce.number().int().min(1).default(10000),
  MAX_ROWS_EXPORT: z.coerce.number().int().min(1).max(1_000_000).default(500000),
  QUERY_TIMEOUT_SEC: z.coerce.number().int().min(1).default(120),
  EXPORT_TIMEOUT_SEC: z.coerce.number().int().min(1).default(900),
  MAX_CONCURRENT_EXECUTIONS: z.coerce.number().int().min(1).default(10),
  MAX_CONCURRENT_EXECUTIONS_PER_USER: z.coerce.number().int().min(1).default(2),
  MAX_CONCURRENT_EXPORTS: z.coerce.number().int().min(1).default(3),
  MAX_OUTPUT_COLUMNS: z.coerce.number().int().min(1).default(60),
  MAX_FILTER_NODES: z.coerce.number().int().min(1).default(100),
  MAX_FILTER_DEPTH: z.coerce.number().int().min(1).default(5),
  SLOW_EXECUTION_MS: z.coerce.number().int().min(100).default(10000),

  RATE_LIMIT_GLOBAL_PER_MIN: z.coerce.number().int().min(1).default(600),
  RATE_LIMIT_LOGIN_PER_IP_PER_5MIN: z.coerce.number().int().min(1).default(20),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: NodeJS.ProcessEnv): { ok: true; data: Env } | { ok: false; errors: string[] } {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: string[] = [];
    for (const [field, msgs] of Object.entries(parsed.error.flatten().fieldErrors)) {
      errors.push(`${field}: ${msgs?.join(", ")}`);
    }
    return { ok: false, errors };
  }

  const e = parsed.data;
  const errors: string[] = [];

  if (e.ORACLE_POOL_MAX <= e.MAX_CONCURRENT_EXECUTIONS + e.ORACLE_METADATA_RESERVE) {
    errors.push("ORACLE_POOL_MAX must be greater than MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE");
  }
  if (e.MAX_ROWS_EXPORT < e.MAX_ROWS_GRID) {
    errors.push("MAX_ROWS_EXPORT must be >= MAX_ROWS_GRID");
  }
  if (e.MAX_PAGE_SIZE > e.MAX_ROWS_GRID) {
    errors.push("MAX_PAGE_SIZE must be <= MAX_ROWS_GRID");
  }
  if (e.SESSION_SECRET === e.DOWNLOAD_TOKEN_SECRET) {
    errors.push("SESSION_SECRET and DOWNLOAD_TOKEN_SECRET must be different values");
  }
  if (e.NODE_ENV === "production") {
    if (
      e.SESSION_SECRET.toLowerCase().includes("replace_with") ||
      e.DOWNLOAD_TOKEN_SECRET.toLowerCase().includes("replace_with")
    ) {
      errors.push("Refusing to start in production with placeholder secrets");
    }
    if (e.CORS_ORIGINS.trim() === "*") {
      errors.push("CORS_ORIGINS must not be '*' in production when credentials are enabled");
    }
    if (e.LDAP_ENABLED) {
      if (!e.LDAP_URL?.startsWith("ldaps://")) {
        errors.push("LDAP_URL must use ldaps:// in production");
      }
      if (!e.LDAP_USER_SEARCH_BASE?.trim()) {
        errors.push("LDAP_USER_SEARCH_BASE is required when LDAP_ENABLED=true in production");
      }
      if (!e.AD_TLS_CA_PATH || !fs.existsSync(e.AD_TLS_CA_PATH)) {
        errors.push("AD_TLS_CA_PATH must point to an existing CA certificate in production");
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: e };
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const res = validateEnv(process.env);
  if (!res.ok) {
    console.error("\n❌ Invalid environment configuration:");
    for (const err of res.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  cachedEnv = res.data;
  return cachedEnv;
}
