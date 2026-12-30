import "dotenv/config";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type oracledb from "oracledb";
import { closePool, withConnection } from "../src/server/db/pool.js";
import { getLogger } from "../src/server/config/logger.js";
import { insertAuditEvent } from "../src/server/services/auditService.js";
import { listSettings } from "../src/server/services/settingsService.js";

export interface RetentionResult {
  executionsDeleted: number;
  auditDeleted: number;
  loginAttemptsDeleted: number;
  sessionsDeleted: number;
  downloadTokensDeleted: number;
}

const RETENTION_BATCH_SIZE = 5000;

async function batchedDelete(
  conn: oracledb.Connection,
  sql: string,
  binds: oracledb.BindParameters
): Promise<number> {
  let total = 0;
  while (true) {
    const res = await conn.execute(sql, binds);
    const affected = res.rowsAffected ?? 0;
    total += affected;
    await conn.commit();
    if (affected < RETENTION_BATCH_SIZE) break;
  }
  return total;
}

export async function runRetentionCleanup(conn: oracledb.Connection): Promise<RetentionResult> {
  const settings = await listSettings(conn);
  const getDays = (key: string, fallback: number, minFloor: number, maxCap = 3650): number => {
    const raw = settings.find((s) => s.key === key)?.value?.trim();
    const parsed = raw && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : fallback;
    const bounded = Number.isSafeInteger(parsed) ? parsed : fallback;
    return Math.min(maxCap, Math.max(minFloor, bounded));
  };

  const execDays = getDays("EXECUTION_RETENTION_DAYS", 90, 7);
  const auditDays = getDays("AUDIT_RETENTION_DAYS", 365, 90);
  const loginDays = getDays("LOGIN_ATTEMPT_RETENTION_DAYS", 30, 30);

  const executionsDeleted = await batchedDelete(
    conn,
    `DELETE FROM DZ_REPORT_EXECUTIONS
     WHERE CREATED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')
       AND STATUS != 'RUNNING'
       AND ROWNUM <= ${RETENTION_BATCH_SIZE}`,
    [execDays]
  );

  const auditDeleted = await batchedDelete(
    conn,
    `DELETE FROM DZ_AUDIT_EVENTS
     WHERE OCCURRED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')
       AND ROWNUM <= ${RETENTION_BATCH_SIZE}`,
    [auditDays]
  );

  const loginAttemptsDeleted = await batchedDelete(
    conn,
    `DELETE FROM DZ_LOGIN_ATTEMPTS
     WHERE OCCURRED_AT < SYSTIMESTAMP - NUMTODSINTERVAL(:1, 'DAY')
       AND ROWNUM <= ${RETENTION_BATCH_SIZE}`,
    [loginDays]
  );

  const sessionsDeleted = await batchedDelete(
    conn,
    `DELETE FROM DZ_USER_SESSIONS
     WHERE (ABSOLUTE_EXPIRES_AT < SYSTIMESTAMP - INTERVAL '7' DAY
            OR (REVOKED_AT IS NOT NULL AND REVOKED_AT < SYSTIMESTAMP - INTERVAL '7' DAY))
       AND ROWNUM <= ${RETENTION_BATCH_SIZE}`,
    []
  );

  const downloadTokensDeleted = await batchedDelete(
    conn,
    `DELETE FROM DZ_CONSUMED_DOWNLOAD_TOKENS
     WHERE EXPIRES_AT < SYSTIMESTAMP
       AND ROWNUM <= ${RETENTION_BATCH_SIZE}`,
    []
  );

  const result: RetentionResult = {
    executionsDeleted,
    auditDeleted,
    loginAttemptsDeleted,
    sessionsDeleted,
    downloadTokensDeleted,
  };

  await insertAuditEvent(conn, {
    eventCategory: "SYSTEM",
    eventType: "RETENTION_CLEANUP_RUN",
    actorUsername: "retention-job",
    detail: { ...result, execDays, auditDays, loginDays },
  });

  return result;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (isMain) {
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
