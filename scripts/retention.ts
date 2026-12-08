import "dotenv/config";
import type oracledb from "oracledb";
import { closePool, withConnection } from "../src/server/db/pool.js";
import { getLogger } from "../src/server/config/logger.js";
import { insertAuditEvent } from "../src/server/services/auditService.js";
import { listSettings } from "../src/server/services/settingsService.js";

export interface RetentionResult {
  executionsDeleted: number;
  auditDeleted: number;
  loginAttemptsDeleted: number;
}

export async function runRetentionCleanup(conn: oracledb.Connection): Promise<RetentionResult> {
  const settings = await listSettings(conn);
  const getDays = (key: string, fallback: number): number => {
    const raw = settings.find((s) => s.key === key)?.value;
    const parsed = raw ? parseInt(raw, 10) : fallback;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  const execDays = getDays("EXECUTION_RETENTION_DAYS", 90);
  const auditDays = getDays("AUDIT_RETENTION_DAYS", 365);
  const loginDays = getDays("LOGIN_ATTEMPT_RETENTION_DAYS", 30);

  const execRes = await conn.execute(
    `DELETE FROM DZ_REPORT_EXECUTIONS WHERE CREATED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')`,
    [execDays]
  );
  const auditRes = await conn.execute(
    `DELETE FROM DZ_AUDIT_EVENTS WHERE OCCURRED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')`,
    [auditDays]
  );
  const loginRes = await conn.execute(
    `DELETE FROM DZ_LOGIN_ATTEMPTS WHERE ATTEMPTED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')`,
    [loginDays]
  );
  await conn.commit();

  const result: RetentionResult = {
    executionsDeleted: execRes.rowsAffected ?? 0,
    auditDeleted: auditRes.rowsAffected ?? 0,
    loginAttemptsDeleted: loginRes.rowsAffected ?? 0,
  };

  await insertAuditEvent(conn, {
    eventCategory: "SYSTEM",
    eventType: "RETENTION_CLEANUP_RUN",
    actorUsername: "retention-job",
    detail: { ...result, execDays, auditDays, loginDays },
  });

  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  withConnection(runRetentionCleanup)
    .then((res) => {
      getLogger().info(res, "Retention cleanup complete");
      return closePool();
    })
    .catch(async (err) => {
      getLogger().error({ err }, "Retention cleanup failed");
      await closePool().catch(() => {});
      process.exit(1);
    });
}
