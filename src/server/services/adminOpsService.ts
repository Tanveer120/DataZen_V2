import type oracledb from "oracledb";
import { getEnv } from "../config/env.js";
import { getPoolStats } from "../db/pool.js";
import { getEffectiveTlsStatus } from "../auth/ad/client.js";
import { rawToUuid } from "../db/raw.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";

export interface AdminExecutionRow {
  executionId: string;
  reportId: string;
  reportName: string;
  reportCode: string;
  versionNumber: number;
  executedByUsername: string;
  status: string;
  rowCount: number | null;
  elapsedMs: number | null;
  isTruncated: boolean;
  errorMessage: string | null;
  createdAt: string;
}

export interface ExecutionLatencyStats {
  totalRuns: number;
  successCount: number;
  errorCount: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

export async function getExecutionStats(conn: oracledb.Connection): Promise<ExecutionLatencyStats> {
  const res = await conn.execute<{
    TOTAL_RUNS: number;
    SUCCESS_COUNT: number;
    ERROR_COUNT: number;
    P50_MS: number | null;
    P95_MS: number | null;
  }>(
    `SELECT
       COUNT(*) AS TOTAL_RUNS,
       SUM(CASE WHEN STATUS = 'SUCCESS' THEN 1 ELSE 0 END) AS SUCCESS_COUNT,
       SUM(CASE WHEN STATUS IN ('ERROR','TIMEOUT') THEN 1 ELSE 0 END) AS ERROR_COUNT,
       PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ELAPSED_MS) AS P50_MS,
       PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY ELAPSED_MS) AS P95_MS
     FROM DZ_REPORT_EXECUTIONS
     WHERE CREATED_AT >= SYSTIMESTAMP - INTERVAL '7' DAY`
  );

  const row = res.rows?.[0];
  return {
    totalRuns: Number(row?.TOTAL_RUNS ?? 0),
    successCount: Number(row?.SUCCESS_COUNT ?? 0),
    errorCount: Number(row?.ERROR_COUNT ?? 0),
    p50Ms: row?.P50_MS != null ? Math.round(Number(row.P50_MS)) : null,
    p95Ms: row?.P95_MS != null ? Math.round(Number(row.P95_MS)) : null,
  };
}

export async function listAllExecutions(
  conn: oracledb.Connection,
  limit = 100
): Promise<AdminExecutionRow[]> {
  const res = await conn.execute<{
    EXECUTION_ID: Buffer;
    REPORT_ID: Buffer;
    REPORT_NAME: string;
    REPORT_CODE: string;
    VERSION_NUMBER: number;
    USERNAME: string;
    STATUS: string;
    ROW_COUNT: number | null;
    ELAPSED_MS: number | null;
    IS_TRUNCATED: string;
    ERROR_MESSAGE: string | null;
    CREATED_AT: Date;
  }>(
    `SELECT e.EXECUTION_ID, e.REPORT_ID, r.REPORT_NAME, r.REPORT_CODE,
            rv.VERSION_NUMBER, u.SAM_ACCOUNT_NAME AS USERNAME, e.STATUS, e.ROW_COUNT, e.ELAPSED_MS,
            e.IS_TRUNCATED, e.ERROR_MESSAGE, e.CREATED_AT
     FROM DZ_REPORT_EXECUTIONS e
     JOIN DZ_REPORTS r ON r.REPORT_ID = e.REPORT_ID
     JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = e.VERSION_ID
     JOIN DZ_USERS u ON u.USER_ID = e.EXECUTED_BY
     ORDER BY e.CREATED_AT DESC
     FETCH FIRST :1 ROWS ONLY`,
    [limit]
  );

  return (res.rows ?? []).map((r) => ({
    executionId: rawToUuid(r.EXECUTION_ID),
    reportId: rawToUuid(r.REPORT_ID),
    reportName: r.REPORT_NAME,
    reportCode: r.REPORT_CODE,
    versionNumber: r.VERSION_NUMBER,
    executedByUsername: r.USERNAME,
    status: r.STATUS,
    rowCount: r.ROW_COUNT,
    elapsedMs: r.ELAPSED_MS,
    isTruncated: r.IS_TRUNCATED === "Y",
    errorMessage: r.ERROR_MESSAGE,
    createdAt: formatDateTime(r.CREATED_AT),
  }));
}

export interface SystemStatusSnapshot {
  oracleOk: boolean;
  oracleLatencyMs: number | null;
  pool: { open: number; inUse: number; available: number } | null;
  ad: {
    urlConfigured: boolean;
    baseDn: string;
    tlsRejectUnauthorized: boolean;
    ldapAllowPlaintext?: boolean;
  };
  migrations: Array<{ version: string; appliedAt: string }>;
  memoryRssMb: number;
  uptimeSec: number;
}

export async function getSystemStatus(conn: oracledb.Connection): Promise<SystemStatusSnapshot> {
  const env = getEnv();
  let oracleOk = false;
  let oracleLatencyMs: number | null = null;
  try {
    const start = Date.now();
    await conn.execute("SELECT 1 FROM DUAL");
    oracleOk = true;
    oracleLatencyMs = Date.now() - start;
  } catch {
    oracleOk = false;
  }

  let migrations: Array<{ version: string; appliedAt: string }> = [];
  try {
    const migRes = await conn.execute<{ VERSION: string; APPLIED_AT: Date }>(
      `SELECT VERSION, APPLIED_AT FROM DZ_SCHEMA_MIGRATIONS ORDER BY VERSION DESC FETCH FIRST 20 ROWS ONLY`
    );
    migrations = (migRes.rows ?? []).map((m) => ({
      version: m.VERSION,
      appliedAt: formatDateTime(m.APPLIED_AT),
    }));
  } catch {
    migrations = [];
  }

  const tlsStatus = getEffectiveTlsStatus();
  return {
    oracleOk,
    oracleLatencyMs,
    pool: getPoolStats(),
    ad: {
      urlConfigured: Boolean(env.LDAP_URL),
      baseDn: env.LDAP_USER_SEARCH_BASE ?? "",
      tlsRejectUnauthorized: tlsStatus.rejectUnauthorized,
      ldapAllowPlaintext: tlsStatus.ldapAllowPlaintext,
    },
    migrations,
    memoryRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    uptimeSec: Math.floor(process.uptime()),
  };
}
