import { getEnv } from "./server/config/env.js";
import { getLogger } from "./server/config/logger.js";
import { initPool, closePool, withConnection } from "./server/db/pool.js";
import { loadMaintenanceModeState, getAuditArtifactRetentionDays } from "./server/services/settingsService.js";
import { cleanupExpiredAuditArtifactsAsync } from "./server/services/executionAuditFiles.js";
import { createApp } from "./app.js";

async function main() {
  const env = getEnv();
  const logger = getLogger();

  try {
    await initPool();
    logger.info("Oracle connection pool initialized");
    const retentionDays = await withConnection(async (conn) => {
      await loadMaintenanceModeState(conn);
      return getAuditArtifactRetentionDays(conn);
    });
    const removed = await cleanupExpiredAuditArtifactsAsync(retentionDays);
    if (removed > 0) logger.info({ removed, retentionDays }, "Cleaned up expired audit artifacts");
  } catch {
    logger.warn("Oracle unreachable at startup; /api/health will report degraded and retry on demand");
  }

  // Register background timers unconditionally so recovery after transient startup outages still works
  const maintTimer = setInterval(() => {
    void withConnection((conn) => loadMaintenanceModeState(conn)).catch(() => {});
  }, 10_000);
  maintTimer.unref();

  const cleanupTimer = setInterval(() => {
    void (async () => {
      const retentionDays = await withConnection((conn) => getAuditArtifactRetentionDays(conn));
      await cleanupExpiredAuditArtifactsAsync(retentionDays);
      await withConnection(async (conn) => {
        await conn.execute(`DELETE FROM DZ_CONSUMED_DOWNLOAD_TOKENS WHERE EXPIRES_AT < SYSTIMESTAMP`);
        await conn.commit();
      });
    })().catch((err) => {
      logger.warn({ err }, "Scheduled maintenance cleanup failed");
    });
  }, 60 * 60_000);
  cleanupTimer.unref();

  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, "DataZen v2 listening");
    if (typeof process.send === "function") {
      process.send("ready");
    }
  });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down gracefully...");
    clearInterval(maintTimer);
    clearInterval(cleanupTimer);
    const forceTimer = setTimeout(() => {
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      process.exit(1);
    }, env.SHUTDOWN_GRACE_MS);
    forceTimer.unref();
    if (typeof server.closeIdleConnections === "function") {
      server.closeIdleConnections();
    }
    server.close(() => {
      void closePool()
        .catch((err) => logger.warn({ err }, "Error closing Oracle pools during shutdown"))
        .finally(() => {
          clearTimeout(forceTimer);
          process.exit(exitCode);
        });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT", 0));
  process.on("SIGTERM", () => shutdown("SIGTERM", 0));
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception; shutting down");
    shutdown("uncaughtException", 1);
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
