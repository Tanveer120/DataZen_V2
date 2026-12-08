import oracledb from "oracledb";
import { getEnv } from "../config/env.js";
import { getLogger } from "../config/logger.js";
import { mapOracleError } from "./errorMapper.js";
import { assertNoNestedAcquisition } from "./executionSession.js";

let pool: oracledb.Pool | null = null;
let poolPromise: Promise<oracledb.Pool> | null = null;

async function initSession(conn: oracledb.Connection): Promise<void> {
  const env = getEnv();
  const tz = env.APP_TIMEZONE.replace(/'/g, "''");
  // Manual ALTER SESSION after getConnection() (pool.sessionCallback hangs in thin mode)
  await conn.execute(`ALTER SESSION SET NLS_DATE_FORMAT = 'DD-MM-YYYY HH24:MI:SS'`);
  await conn.execute(`ALTER SESSION SET TIME_ZONE = '${tz}'`);
}

export async function initPool(): Promise<oracledb.Pool> {
  if (pool) return pool;
  if (poolPromise) return poolPromise;

  const env = getEnv();
  oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
  oracledb.autoCommit = false;
  oracledb.fetchArraySize = env.ORACLE_FETCH_ARRAY_SIZE;
  oracledb.fetchAsString = [oracledb.CLOB];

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

export async function getConnection(): Promise<oracledb.Connection> {
  assertNoNestedAcquisition();
  const activePool = await initPool();
  const conn = await activePool.getConnection();
  await initSession(conn);
  return conn;
}

export async function withConnection<T>(fn: (conn: oracledb.Connection) => Promise<T>): Promise<T> {
  const conn = await getConnection();
  try {
    return await fn(conn);
  } finally {
    await conn.close().catch(() => {});
  }
}

export function getPoolStats() {
  if (!pool) return null;
  const p = pool as oracledb.Pool & { connectionsAvailable?: number };
  const open = p.connectionsOpen ?? p.connectionsInUse + (p.connectionsAvailable ?? 0);
  return {
    open,
    inUse: p.connectionsInUse,
    available: p.connectionsAvailable ?? Math.max(0, open - p.connectionsInUse),
  };
}

export async function closePool(graceSeconds = 10): Promise<void> {
  if (!pool) return;
  const target = pool;
  pool = null;
  poolPromise = null;
  await target.close(graceSeconds * 1000);
}
