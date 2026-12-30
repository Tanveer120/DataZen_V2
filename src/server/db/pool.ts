import oracledb from "oracledb";
import { getEnv, isValidAppTimezone } from "../config/env.js";
import { getLogger } from "../config/logger.js";
import { mapOracleError } from "./errorMapper.js";
import { assertNoNestedAcquisition } from "./executionSession.js";

let pool: oracledb.Pool | null = null;
let poolPromise: Promise<oracledb.Pool> | null = null;
let reportPool: oracledb.Pool | null = null;
let reportPoolPromise: Promise<oracledb.Pool> | null = null;

const dirtyConnections = new WeakSet<oracledb.Connection>();

export function markConnectionDirty(conn: oracledb.Connection): void {
  dirtyConnections.add(conn);
}

async function closeSafely(conn: oracledb.Connection): Promise<void> {
  const drop = dirtyConnections.has(conn);
  if (drop) {
    dirtyConnections.delete(conn);
  } else {
    try {
      conn.callTimeout = 0;
    } catch {
      // ignore if connection already closed
    }
  }
  await (drop ? conn.close({ drop: true }) : conn.close()).catch(() => {});
}

async function initSession(conn: oracledb.Connection): Promise<void> {
  const env = getEnv();
  if (!isValidAppTimezone(env.APP_TIMEZONE)) {
    throw new Error(`Invalid APP_TIMEZONE value: ${env.APP_TIMEZONE}`);
  }
  const tz = env.APP_TIMEZONE.trim().replace(/'/g, "");
  // Manual ALTER SESSION after getConnection() (pool.sessionCallback hangs in thin mode)
  await conn.execute(`ALTER SESSION SET NLS_DATE_FORMAT = 'DD-MM-YYYY HH24:MI:SS'`);
  await conn.execute(`ALTER SESSION SET TIME_ZONE = '${tz}'`);
}

function configureOracledbDefaults(fetchArraySize: number): void {
  oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
  oracledb.autoCommit = false;
  oracledb.fetchArraySize = fetchArraySize;
  oracledb.fetchAsString = [oracledb.CLOB];
}

export async function initPool(): Promise<oracledb.Pool> {
  if (pool) return pool;
  if (poolPromise) return poolPromise;

  const env = getEnv();
  configureOracledbDefaults(env.ORACLE_FETCH_ARRAY_SIZE);

  poolPromise = oracledb
    .createPool({
      user: env.ORACLE_USER,
      password: env.ORACLE_PASSWORD,
      connectString: `${env.ORACLE_HOST}:${env.ORACLE_PORT}/${env.ORACLE_SERVICE}`,
      poolMin: env.ORACLE_POOL_MIN,
      poolMax: env.ORACLE_POOL_MAX,
      poolIncrement: env.ORACLE_POOL_INCREMENT,
      poolTimeout: env.ORACLE_POOL_TIMEOUT_SEC,
      queueTimeout: env.ORACLE_QUEUE_TIMEOUT_MS,
      poolPingInterval: env.ORACLE_PING_INTERVAL_SEC,
      stmtCacheSize: env.ORACLE_STMT_CACHE_SIZE,
    })
    .then((created) => {
      pool = created;
      return created;
    })
    .catch((err) => {
      poolPromise = null;
      getLogger().error({ err }, "Failed to initialize Oracle connection pool");
      throw mapOracleError(err, env.NODE_ENV === "production");
    });

  return poolPromise;
}

export function hasSeparateReportPool(): boolean {
  const env = getEnv();
  return Boolean(env.ORACLE_REPORT_USER && env.ORACLE_REPORT_PASSWORD);
}

export async function initReportPool(): Promise<oracledb.Pool> {
  if (!hasSeparateReportPool()) {
    return initPool();
  }
  if (reportPool) return reportPool;
  if (reportPoolPromise) return reportPoolPromise;

  const env = getEnv();
  configureOracledbDefaults(env.ORACLE_FETCH_ARRAY_SIZE);

  reportPoolPromise = oracledb
    .createPool({
      user: env.ORACLE_REPORT_USER!,
      password: env.ORACLE_REPORT_PASSWORD!,
      connectString: `${env.ORACLE_HOST}:${env.ORACLE_PORT}/${env.ORACLE_SERVICE}`,
      poolMin: Math.min(2, env.ORACLE_POOL_MIN),
      poolMax: env.ORACLE_POOL_MAX,
      poolIncrement: env.ORACLE_POOL_INCREMENT,
      poolTimeout: env.ORACLE_POOL_TIMEOUT_SEC,
      queueTimeout: env.ORACLE_QUEUE_TIMEOUT_MS,
      poolPingInterval: env.ORACLE_PING_INTERVAL_SEC,
      stmtCacheSize: env.ORACLE_STMT_CACHE_SIZE,
    })
    .then((created) => {
      reportPool = created;
      return created;
    })
    .catch((err) => {
      reportPoolPromise = null;
      getLogger().error({ err }, "Failed to initialize Oracle read-only report connection pool");
      throw mapOracleError(err, env.NODE_ENV === "production");
    });

  return reportPoolPromise;
}

export async function beginReadOnlyTransaction(conn: oracledb.Connection): Promise<void> {
  await conn.commit().catch(() => {});
  await conn.execute(`SET TRANSACTION READ ONLY`);
}

export async function endReadOnlyTransaction(conn: oracledb.Connection): Promise<void> {
  await conn.commit().catch(() => {});
}

export async function getConnection(): Promise<oracledb.Connection> {
  assertNoNestedAcquisition();
  const activePool = await initPool();
  const conn = await activePool.getConnection();
  try {
    await initSession(conn);
    conn.callTimeout = 0;
    return conn;
  } catch (err) {
    markConnectionDirty(conn);
    await closeSafely(conn);
    throw err;
  }
}

export async function getReportConnection(): Promise<oracledb.Connection> {
  assertNoNestedAcquisition();
  const env = getEnv();
  const activePool = await initReportPool();
  const conn = await activePool.getConnection();
  try {
    await initSession(conn);
    conn.callTimeout = env.QUERY_TIMEOUT_SEC * 1000;
    return conn;
  } catch (err) {
    markConnectionDirty(conn);
    await closeSafely(conn);
    throw err;
  }
}

export async function withConnection<T>(fn: (conn: oracledb.Connection) => Promise<T>): Promise<T> {
  const conn = await getConnection();
  try {
    return await fn(conn);
  } finally {
    await closeSafely(conn);
  }
}

/**
 * Execute read-only/report workloads on the sandboxed report pool when
 * ORACLE_REPORT_USER/ORACLE_REPORT_PASSWORD is configured (falls back to main pool otherwise).
 */
export async function withReportConnection<T>(
  fn: (conn: oracledb.Connection) => Promise<T>,
  opts?: { readOnlyTransaction?: boolean }
): Promise<T> {
  const conn = await getReportConnection();
  try {
    if (opts?.readOnlyTransaction) {
      await beginReadOnlyTransaction(conn);
    }
    return await fn(conn);
  } finally {
    if (opts?.readOnlyTransaction) {
      await endReadOnlyTransaction(conn);
    }
    await closeSafely(conn);
  }
}

export function getPoolStats() {
  if (!pool) return null;
  const p = pool as oracledb.Pool & { connectionsAvailable?: number };
  const open = p.connectionsOpen ?? p.connectionsInUse + (p.connectionsAvailable ?? 0);
  const rp = reportPool as (oracledb.Pool & { connectionsAvailable?: number }) | null;
  const reportOpen = rp ? rp.connectionsOpen ?? rp.connectionsInUse + (rp.connectionsAvailable ?? 0) : 0;
  const reportInUse = rp ? rp.connectionsInUse : 0;
  return {
    open,
    inUse: p.connectionsInUse,
    available: p.connectionsAvailable ?? Math.max(0, open - p.connectionsInUse),
    ...(rp
      ? {
          reportPool: {
            open: reportOpen,
            inUse: reportInUse,
            available: rp.connectionsAvailable ?? Math.max(0, reportOpen - reportInUse),
          },
        }
      : {}),
  };
}

export async function closePool(graceSeconds = 10): Promise<void> {
  const targets: oracledb.Pool[] = [];
  if (pool) {
    targets.push(pool);
    pool = null;
    poolPromise = null;
  }
  if (reportPool) {
    targets.push(reportPool);
    reportPool = null;
    reportPoolPromise = null;
  }
  // node-oracledb pool.close(drainTime) expects seconds, not milliseconds
  await Promise.all(targets.map((p) => p.close(graceSeconds)));
}
