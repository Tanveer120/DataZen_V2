import { getEnv } from "./server/config/env.js";
import { getLogger } from "./server/config/logger.js";
import { initPool, closePool, withConnection } from "./server/db/pool.js";
import { loadMaintenanceModeState, getAuditArtifactRetentionDays } from "./server/services/settingsService.js";
import { cleanupExpiredAuditArtifacts } from "./server/services/executionAuditFiles.js";
import { createApp } from "./app.js";

async function main() {
  const env = getEnv();
  const logger = getLogger();

  try {
    await initPool();
    logger.info("Oracle connection pool initialized");
    await withConnection(async (conn) => {
      await loadMaintenanceModeState(conn);
      const retentionDays = await getAuditArtifactRetentionDays(conn);
      const removed = cleanupExpiredAuditArtifacts(retentionDays);
      if (removed > 0) logger.info({ removed, retentionDays }, "Cleaned up expired audit artifacts");
    });
    setInterval(() => {
      void withConnection((conn) => loadMaintenanceModeState(conn)).catch(() => {});
    }, 10_000).unref();
    setInterval(() => {
      void withConnection(async (conn) => {
        const retentionDays = await getAuditArtifactRetentionDays(conn);
        cleanupExpiredAuditArtifacts(retentionDays);
      }).catch(() => {});
    }, 60 * 60_000).unref();
  } catch {
    logger.warn("Oracle unreachable at startup; /api/health will report degraded and retry on demand");
  }

  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, "DataZen v2 listening");
    if (typeof process.send === "function") {
      process.send("ready");
    }
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down gracefully...");
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), env.SHUTDOWN_GRACE_MS).unref();
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
