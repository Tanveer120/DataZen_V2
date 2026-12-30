import "dotenv/config";
import fs from "node:fs";
import { z } from "zod";
import { validateStaticUserFilter } from "../auth/ad/filter.js";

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

const envTrustProxy = z.preprocess((val) => {
  if (val === undefined || val === "") return false;
  if (typeof val === "boolean" || typeof val === "number") return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    const lower = trimmed.toLowerCase();
    if (lower === "false" || lower === "0") return false;
    if (lower === "true") return true;
    if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
    return trimmed;
  }
  return val;
}, z.union([z.boolean(), z.number().int().min(0).max(10), z.string().min(1)]).default(false));

const APP_TIMEZONE_RE = /^[A-Za-z0-9_/+:-]{1,64}$/;
const OFFSET_TZ_RE = /^[+-](?:0\d|1[0-4]):[0-5]\d$/;

export function isValidAppTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!APP_TIMEZONE_RE.test(trimmed)) return false;
  if (OFFSET_TZ_RE.test(trimmed) || trimmed.toUpperCase() === "UTC") return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_NAME: z.string().default("DataZen"),
  APP_TIMEZONE: z
    .string()
    .default("Asia/Kolkata")
    .refine(isValidAppTimezone, "APP_TIMEZONE must be a valid IANA time zone or UTC offset (e.g. Asia/Kolkata, +05:30)"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  LOG_DIR: z.string().default("./logs"),
  LOG_SQL: envBool(false),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default("127.0.0.1"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  TRUST_PROXY: envTrustProxy,
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(1000).default(20000),

  ORACLE_HOST: z.string().default("localhost"),
  ORACLE_PORT: z.coerce.number().int().min(1).max(65535).default(1521),
  ORACLE_SERVICE: z.string().default("XEPDB1"),
  ORACLE_USER: z.string().min(1),
  ORACLE_PASSWORD: z.string().min(1),
  ORACLE_REPORT_USER: z.string().min(1).optional(),
  ORACLE_REPORT_PASSWORD: z.string().min(1).optional(),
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
  DEV_LOCAL_AUTH: envBool(false),

  SESSION_SECRET: z.string().min(64),
  SESSION_ACCESS_TTL_SEC: z.coerce.number().int().min(300).max(3600).default(900),
  SESSION_REFRESH_TTL_SEC: z.coerce.number().int().min(600).max(86400).default(28800),
  SESSION_ABSOLUTE_TTL_SEC: z.coerce.number().int().min(600).max(86400).default(43200),
  DOWNLOAD_TOKEN_SECRET: z.string().min(64),
  DOWNLOAD_TOKEN_TTL_SEC: z.coerce.number().int().min(10).max(600).default(60),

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
  if (e.SESSION_REFRESH_TTL_SEC > e.SESSION_ABSOLUTE_TTL_SEC) {
    errors.push("SESSION_REFRESH_TTL_SEC must be <= SESSION_ABSOLUTE_TTL_SEC");
  }
  if (e.SESSION_SECRET === e.DOWNLOAD_TOKEN_SECRET) {
    errors.push("SESSION_SECRET and DOWNLOAD_TOKEN_SECRET must be different values");
  }
  const hasPlaceholder = (val: string) => {
    const lower = val.trim().toLowerCase();
    return lower.includes("replace_with") || lower.includes("change_me");
  };
  if (hasPlaceholder(e.SESSION_SECRET) || hasPlaceholder(e.DOWNLOAD_TOKEN_SECRET)) {
    errors.push("SESSION_SECRET and DOWNLOAD_TOKEN_SECRET must not contain placeholder strings in any environment");
  }
  if ((e.ORACLE_REPORT_USER && !e.ORACLE_REPORT_PASSWORD) || (!e.ORACLE_REPORT_USER && e.ORACLE_REPORT_PASSWORD)) {
    errors.push("ORACLE_REPORT_USER and ORACLE_REPORT_PASSWORD must both be set together");
  }
  if (e.NODE_ENV !== "test") {
    if (new Set(e.SESSION_SECRET).size < 8 || new Set(e.DOWNLOAD_TOKEN_SECRET).size < 8) {
      errors.push("SESSION_SECRET and DOWNLOAD_TOKEN_SECRET must be high-entropy random values");
    }
    if (e.ORACLE_PASSWORD.trim().toLowerCase() === "change_me") {
      errors.push("ORACLE_PASSWORD must not use placeholder 'change_me'");
    }
    const isLoopbackOracle = ["localhost", "127.0.0.1", "::1"].includes(e.ORACLE_HOST.trim().toLowerCase());
    if ((e.NODE_ENV === "production" || !isLoopbackOracle) && e.ORACLE_PASSWORD.trim().toLowerCase() === "tiger") {
      errors.push("ORACLE_PASSWORD must not use the default password 'tiger'");
    }
    if (e.ORACLE_REPORT_PASSWORD && ["change_me", "tiger"].includes(e.ORACLE_REPORT_PASSWORD.trim().toLowerCase())) {
      errors.push("ORACLE_REPORT_PASSWORD must not use placeholder or default passwords");
    }
    if (e.DEV_LOCAL_AUTH) {
      const isLoopbackBind = ["localhost", "127.0.0.1", "::1"].includes(e.HOST.trim().toLowerCase());
      if (e.NODE_ENV !== "development" || e.LDAP_ENABLED || !isLoopbackBind || e.APP_BASE_URL.startsWith("https://")) {
        errors.push("DEV_LOCAL_AUTH=true is only allowed in development bound to a loopback HOST over HTTP with LDAP disabled");
      }
    }
  }

  const corsEntries = e.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  if (e.NODE_ENV === "production" && corsEntries.length === 0) {
    errors.push("CORS_ORIGINS must explicitly list allowed https:// origins in production");
  }
  for (const origin of corsEntries) {
    if (origin === "*" || origin.toLowerCase() === "null") {
      errors.push("CORS_ORIGINS must not contain '*' or 'null'");
      continue;
    }
    try {
      const u = new URL(origin);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        errors.push(`CORS_ORIGINS entry must use http or https: ${origin}`);
      }
      if (u.pathname !== "/" || u.search || u.hash || origin !== u.origin) {
        errors.push(`CORS_ORIGINS entry must be a canonical origin without path, trailing slash, or query: ${origin}`);
      }
      if (e.NODE_ENV === "production") {
        if (u.protocol !== "https:") {
          errors.push(`CORS_ORIGINS entries must use https:// in production: ${origin}`);
        }
        if (["localhost", "127.0.0.1", "[::1]"].includes(u.hostname.toLowerCase())) {
          errors.push(`CORS_ORIGINS must not include localhost/loopback in production: ${origin}`);
        }
      }
    } catch {
      errors.push(`CORS_ORIGINS contains invalid URL: ${origin}`);
    }
  }

  if (e.LDAP_ENABLED) {
    const urls = (e.LDAP_URL ?? "").split(",").map((u) => u.trim()).filter(Boolean);
    if (urls.length === 0) {
      errors.push("LDAP_URL is required when LDAP_ENABLED=true");
    }
    for (const url of urls) {
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(url);
      } catch {
        errors.push(`LDAP_URL contains invalid URL: ${url}`);
        continue;
      }
      if (parsedUrl.protocol !== "ldaps:") {
        if (e.NODE_ENV === "production" || !e.LDAP_ALLOW_PLAINTEXT || parsedUrl.protocol !== "ldap:") {
          errors.push(`Every LDAP_URL must use ldaps:// (insecure URL: ${url})`);
        }
      }
      if (!parsedUrl.hostname) {
        errors.push(`LDAP_URL entry is missing a hostname: ${url}`);
      }
    }
    if (!e.LDAP_BIND_DN?.trim() || !e.LDAP_BIND_PASSWORD) {
      errors.push("LDAP_BIND_DN and LDAP_BIND_PASSWORD are required when LDAP_ENABLED=true");
    }
    try {
      validateStaticUserFilter(e.LDAP_USER_FILTER);
    } catch (err) {
      errors.push(`LDAP_USER_FILTER invalid: ${err instanceof Error ? err.message : "invalid filter"}`);
    }
  }

  if (e.NODE_ENV === "production") {
    if (!e.APP_BASE_URL.startsWith("https://")) {
      errors.push("APP_BASE_URL must use https:// in production");
    }
    if (e.TRUST_PROXY === true) {
      errors.push("TRUST_PROXY must be a hop count (e.g. 1) or proxy subnet (e.g. loopback) instead of boolean 'true' in production");
    }
    if (typeof e.TRUST_PROXY === "string" && ["0.0.0.0/0", "::/0", "*"].includes(e.TRUST_PROXY.trim())) {
      errors.push("TRUST_PROXY must not trust all IP ranges (0.0.0.0/0, ::/0, *) in production");
    }
    if (e.LDAP_ENABLED) {
      if (e.LDAP_ALLOW_PLAINTEXT) {
        errors.push("LDAP_ALLOW_PLAINTEXT must be false in production");
      }
      if (!e.LDAP_USER_SEARCH_BASE?.trim()) {
        errors.push("LDAP_USER_SEARCH_BASE is required when LDAP_ENABLED=true in production");
      }
      let caValid = false;
      if (e.AD_TLS_CA_PATH) {
        try {
          caValid = fs.statSync(e.AD_TLS_CA_PATH).isFile();
        } catch {
          caValid = false;
        }
      }
      if (!caValid) {
        errors.push("AD_TLS_CA_PATH must point to an existing readable CA certificate file in production");
      }
      if (e.LDAP_BIND_PASSWORD?.trim().toLowerCase() === "change_me") {
        errors.push("Refusing to start in production with placeholder LDAP_BIND_PASSWORD");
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
