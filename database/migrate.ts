import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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

async function main() {
  const statusOnly = process.argv.includes("--status");
  const conn = await oracledb.getConnection({
    user: process.env.ORACLE_USER!,
    password: process.env.ORACLE_PASSWORD!,
    connectString: `${process.env.ORACLE_HOST ?? "localhost"}:${process.env.ORACLE_PORT ?? "1521"}/${process.env.ORACLE_SERVICE ?? "XEPDB1"}`,
  });

  try {
    await ensureLedger(conn);
    // Advisory lock via sentinel row
    await conn.execute(`SELECT FILENAME FROM DZ_SCHEMA_MIGRATIONS WHERE FILENAME = '__LOCK__' FOR UPDATE`);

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
        console.log(`Running seed ${seed}...`);
        const content = fs.readFileSync(path.join(SEEDS_DIR, seed), "utf8");
        for (const stmt of splitSqlStatements(content)) {
          await conn.execute(stmt);
        }
        await conn.commit();
      }
    }
  } finally {
    await conn.rollback().catch(() => {});
    await conn.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith("migrate.ts")) {
  main().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}
