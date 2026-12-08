import pino from "pino";
import { getEnv } from "./env.js";

const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "*.password",
  "*.passwordHash",
  "*.accessToken",
  "*.refreshToken",
  "*.SESSION_SECRET",
  "*.LDAP_BIND_PASSWORD",
  "*.bindPassword",
  "binds.*",
];

let loggerInstance: pino.Logger | null = null;

export function getLogger(): pino.Logger {
  if (loggerInstance) return loggerInstance;
  const env = getEnv();
  loggerInstance = pino({
    level: env.LOG_LEVEL,
    base: { service: "datazen", version: "2.0.0" },
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
  });
  return loggerInstance;
}
