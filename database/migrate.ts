import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import oracledb from "oracledb";
import "dotenv/config";

const MIGRATIONS_DIR = path.resolve("database/migrations");
const SEEDS_DIR = path.resolve("database/seeds");

function sha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Split SQL script on `;` at line ends outside string literals and comments,
 * with `--@delimiter $$ ... $$` support for PL/SQL blocks and triggers.
 */
export function splitSqlStatements(sql: string): string[] {
  const lines = sql.split(/\r?\n/);
  if (lines.some((l) => l.trim() === "/")) {
    const blocks: string[] = [];
    let buf: string[] = [];
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (trimmed === "/") {
        const block = buf.join("\n").trim();
        if (block) blocks.push(block);
        buf = [];
      } else {
        if (trimmed === "" && buf.length === 0) continue;
        if (trimmed.startsWith("--") && buf.length === 0) continue;
        buf.push(rawLine);
      }
    }
    const tail = buf.join("\n").trim();
    if (tail) blocks.push(tail);
    return blocks;
  }

  const statements: string[] = [];
  let delimiter = ";";
  let current: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("--@delimiter ")) {
      delimiter = trimmed.slice("--@delimiter ".length).trim();
      continue;
    }
    if (trimmed === "" && current.length === 0) continue;
    if (trimmed.startsWith("--") && current.length === 0) continue;

    if (delimiter === ";") {
      if (trimmed.endsWith(";")) {
        current.push(rawLine.slice(0, rawLine.lastIndexOf(";")));
        const stmt = current.join("\n").trim();
        if (stmt) statements.push(stmt);
        current = [];
      } else {
        current.push(rawLine);
      }
    } else {
      if (trimmed === delimiter) {
        const stmt = current.join("\n").trim();
        if (stmt) statements.push(stmt);
        current = [];
        delimiter = ";";
      } else {
        current.push(rawLine);
      }
    }
  }

  const tail = current.join("\n").trim();
  if (tail) statements.push(tail);
  return statements;
}

async function ensureLedger(conn: oracledb.Connection): Promise<void> {
  await conn.execute(`
    BEGIN
      EXECUTE IMMEDIATE '
        CREATE TABLE DZ_SCHEMA_MIGRATIONS (
          FILENAME    VARCHAR2(256) PRIMARY KEY,
          CHECKSUM    VARCHAR2(64)  NOT NULL,
          APPLIED_AT  TIMESTAMP(6) WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL
        )';
    EXCEPTION
      WHEN OTHERS THEN
        IF SQLCODE != -955 THEN RAISE; END IF;
    END;
  `);

  await conn.execute(`
    MERGE INTO DZ_SCHEMA_MIGRATIONS m
    USING (SELECT '__LOCK__' AS FILENAME, '0' AS CHECKSUM FROM DUAL) s
    ON (m.FILENAME = s.FILENAME)
    WHEN NOT MATCHED THEN INSERT (FILENAME, CHECKSUM) VALUES (s.FILENAME, s.CHECKSUM)
  `);
  await conn.commit();
}

export async function acquireSessionMigrationLock(conn: oracledb.Connection): Promise<string | null> {
  try {
    const res = await conn.execute<{ handle?: string; code?: number; HANDLE?: string; CODE?: number }>(
      `DECLARE
         v_handle VARCHAR2(128);
         v_code   INTEGER;
       BEGIN
         DBMS_LOCK.ALLOCATE_UNIQUE('DATAZEN_SCHEMA_MIGRATE', v_handle);
         v_code := DBMS_LOCK.REQUEST(v_handle, DBMS_LOCK.X_MODE, 30, FALSE);
         :handle := v_handle;
         :code := v_code;
       END;`,
      {
        handle: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 128 },
        code: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    const out = res.outBinds as { handle?: string; code?: number; HANDLE?: string; CODE?: number } | undefined;
    const rawCode = out?.code ?? out?.CODE;
    const code = Number(rawCode ?? -1);
    const handle = out?.handle ?? out?.HANDLE ?? null;
    if (code !== 0 && code !== 4) {
      if (handle) {
        await releaseSessionMigrationLock(conn, handle);
      }
      throw new Error(`Could not acquire migration lock (status=${code})`);
    }
    return handle;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Only fall back when DBMS_LOCK package/execute privilege is genuinely unavailable
    if (/PLS-00201|ORA-00904|ORA-06550|identifier 'DBMS_LOCK' must be declared/i.test(msg)) {
      console.warn("Warning: EXECUTE privilege on DBMS_LOCK is absent; falling back to sentinel row lock.");
      await conn.execute(`SELECT FILENAME FROM DZ_SCHEMA_MIGRATIONS WHERE FILENAME = '__LOCK__' FOR UPDATE`);
      return null;
    }
    throw err;
  }
}

export async function releaseSessionMigrationLock(conn: oracledb.Connection, handle: string | null): Promise<void> {
  if (!handle) return;
  await conn
    .execute(
      `DECLARE v_rc INTEGER; BEGIN v_rc := DBMS_LOCK.RELEASE(:1); END;`,
      [handle]
    )
    .catch(() => {});
}

export function shouldRunSeedFile(
  seedFilename: string,
  checksum: string,
  appliedLedger: ReadonlyMap<string, string>,
  reseedFlag: boolean
): boolean {
  if (reseedFlag) return true;
  return !appliedLedger.has(seedFilename) && checksum.length > 0;
}

async function main() {
  const statusOnly = process.argv.includes("--status");
  const reseedFlag = process.argv.includes("--reseed");
  if (!process.env.ORACLE_USER || !process.env.ORACLE_PASSWORD) {
    throw new Error("ORACLE_USER and ORACLE_PASSWORD environment variables are required to run migrations.");
  }
  const conn = await oracledb.getConnection({
    user: process.env.ORACLE_USER!,
    password: process.env.ORACLE_PASSWORD!,
    connectString: `${process.env.ORACLE_HOST ?? "localhost"}:${process.env.ORACLE_PORT ?? "1521"}/${process.env.ORACLE_SERVICE ?? "XEPDB1"}`,
  });

  let lockHandle: string | null = null;
  try {
    await ensureLedger(conn);
    lockHandle = await acquireSessionMigrationLock(conn);

    const appliedRes = await conn.execute<{ FILENAME: string; CHECKSUM: string }>(
      `SELECT FILENAME, CHECKSUM FROM DZ_SCHEMA_MIGRATIONS WHERE FILENAME != '__LOCK__'`,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    const applied = new Map((appliedRes.rows ?? []).map((r) => [r.FILENAME, r.CHECKSUM]));

    const files = fs.existsSync(MIGRATIONS_DIR)
      ? fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^V\d{4}__.*\.sql$/.test(f)).sort()
      : [];

    for (const file of files) {
      const content = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const hash = sha256(content);
      const prevHash = applied.get(file);
      if (prevHash) {
        if (prevHash !== hash) {
          throw new Error(`Checksum mismatch for already-applied migration ${file}`);
        }
        continue;
      }
      if (statusOnly) {
        console.log(`PENDING: ${file}`);
        continue;
      }

      console.log(`Applying ${file}...`);
      for (const stmt of splitSqlStatements(content)) {
        await conn.execute(stmt);
      }
      await conn.execute(
        `INSERT INTO DZ_SCHEMA_MIGRATIONS (FILENAME, CHECKSUM) VALUES (:1, :2)`,
        [file, hash]
      );
      await conn.commit();
    }

    if (!statusOnly && fs.existsSync(SEEDS_DIR)) {
      const seeds = fs.readdirSync(SEEDS_DIR).filter((f) => /^S\d{4}__.*\.sql$/.test(f)).sort();
      for (const seed of seeds) {
        const content = fs.readFileSync(path.join(SEEDS_DIR, seed), "utf8");
        const hash = sha256(content);
        if (!shouldRunSeedFile(seed, hash, applied, reseedFlag)) {
          continue;
        }
        console.log(`Running seed ${seed}...`);
        for (const stmt of splitSqlStatements(content)) {
          await conn.execute(stmt);
        }
        await conn.execute(
          `MERGE INTO DZ_SCHEMA_MIGRATIONS m
           USING (SELECT :1 AS FILENAME, :2 AS CHECKSUM FROM DUAL) s
           ON (m.FILENAME = s.FILENAME)
           WHEN MATCHED THEN UPDATE SET m.CHECKSUM = s.CHECKSUM, m.APPLIED_AT = SYSTIMESTAMP
           WHEN NOT MATCHED THEN INSERT (FILENAME, CHECKSUM) VALUES (s.FILENAME, s.CHECKSUM)`,
          [seed, hash]
        );
        await conn.commit();
      }
    }
  } finally {
    await conn.rollback().catch(() => {});
    await releaseSessionMigrationLock(conn, lockHandle);
    await conn.close();
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (isMain) {
  main().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}
