import { describe, it, expect } from "vitest";
import { validateEnv } from "../../src/server/config/env.js";
import { uuidToRaw, rawToUuid, newUuidRaw } from "../../src/server/db/raw.js";
import { mapOracleError } from "../../src/server/db/errorMapper.js";
import { splitSqlStatements } from "../../database/migrate.js";
import { AppShell } from "../../src/web/views/layouts/AppShell.js";
import { ErrorState } from "../../src/web/views/components/Primitives.js";

const validBaseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  ORACLE_USER: "DZAPP",
  ORACLE_PASSWORD: "secret",
  SESSION_SECRET: "a".repeat(64),
  DOWNLOAD_TOKEN_SECRET: "b".repeat(64),
};

describe("Phase 1 — Config, RAW(16), ErrorMapper, Migrate & @kitajs/html", () => {
  it("validates a valid env and rejects identical secrets", () => {
    expect(validateEnv(validBaseEnv).ok).toBe(true);
    const bad = validateEnv({ ...validBaseEnv, DOWNLOAD_TOKEN_SECRET: "a".repeat(64) });
    expect(bad.ok).toBe(false);
  });

  it("rejects ORACLE_POOL_MAX <= MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE", () => {
    const bad = validateEnv({
      ...validBaseEnv,
      ORACLE_POOL_MAX: "12",
      MAX_CONCURRENT_EXECUTIONS: "10",
      ORACLE_METADATA_RESERVE: "5",
    });
    expect(bad.ok).toBe(false);
  });

  it("round-trips UUID <-> Oracle RAW(16) without byte-order corruption", () => {
    const { uuid, raw } = newUuidRaw();
    expect(raw).toHaveLength(16);
    expect(rawToUuid(raw)).toBe(uuid);
    expect(uuidToRaw("01234567-89ab-cdef-0123-456789abcdef").toString("hex")).toBe(
      "0123456789abcdef0123456789abcdef"
    );
  });

  it("maps Oracle errors safely without leaking raw ORA text in production", () => {
    const err942 = mapOracleError({ errorNum: 942, message: "ORA-00942: secret table" }, true);
    expect(err942.code).toBe("ORACLE_INSUFFICIENT_PRIVILEGE");
    expect(err942.message).not.toContain("secret table");

    const unknown = mapOracleError({ errorNum: 99999, message: "ORA-99999: internal" }, true);
    expect(unknown.message).not.toContain("ORA-99999");
  });

  it("splits SQL statements and PL/SQL blocks with --@delimiter $$", () => {
    const sql = `
      CREATE TABLE T1 (ID NUMBER);
      --@delimiter $$
      BEGIN
        NULL;
      END;
      $$
      CREATE INDEX I1 ON T1 (ID);
    `;
    const stmts = splitSqlStatements(sql);
    expect(stmts).toHaveLength(3);
    expect(stmts[1]).toContain("BEGIN");
    expect(stmts[1]).toContain("END;");
  });

  it("auto-escapes XSS payloads in @kitajs/html components", () => {
    const html = String(
      AppShell({
        title: '<script>alert("xss")</script>',
        username: "<img src=x onerror=alert(1)>",
        children: ErrorState({ message: "<svg onload=alert(1)>" }),
      })
    );
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload");
    expect(html).toContain("&lt;script>");
  });
});
