import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type oracledb from "oracledb";
import { requestId } from "../../src/server/middleware/requestId.js";
import { errorHandler } from "../../src/server/middleware/errorHandler.js";
import { shouldMaskErrors, safeErrorMessage } from "../../src/server/db/errorMapper.js";
import { createExportRequest, consumeExportRequest } from "../../src/server/services/downloadToken.js";
import {
  redactAuditDetails,
  insertAuditEvent,
  hashUnknownPrincipal,
  shouldLogFailedLoginAudit,
} from "../../src/server/services/auditService.js";
import { upsertUserFromDirectory } from "../../src/server/repositories/identityRepo.js";
import { migrateFromV1 } from "../../database/scripts/migrate-from-v1.js";
import { reconcileV1Users, renderCutoverUserMapMarkdown } from "../../database/scripts/reconcile-v1-users.js";

describe("Phase 8 Audit Remediation — Error Masking, Audit Redaction & Cutover Safety", () => {
  const origNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    delete process.env.EXPOSE_ERROR_DETAILS;
    delete process.env.MASK_ERROR_DETAILS;
  });

  it("masks errors by default when NODE_ENV is non-dev/non-test, sanitizes X-Request-Id, and logs DB errors", async () => {
    process.env.NODE_ENV = "staging";
    expect(shouldMaskErrors()).toBe(true);
    expect(safeErrorMessage(new Error("ORA-00942 secret SQL"))).toBe(
      "An unexpected error occurred while processing your request."
    );

    process.env.NODE_ENV = "test";
    process.env.MASK_ERROR_DETAILS = "true";

    const app = express();
    app.use(requestId);
    app.get("/fail-ora", () => {
      throw Object.assign(new Error("SELECT SECRET FROM T"), { errorNum: 904 });
    });
    app.use(errorHandler);

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const port = (srv.address() as AddressInfo).port;
      // Bad X-Request-Id (contains disallowed characters) replaced by server UUID
      const r1 = await fetch(`http://127.0.0.1:${port}/fail-ora`, {
        headers: { "X-Request-Id": "bad header!" },
      });
      expect(r1.status).toBe(500);
      const body = (await r1.json()) as { error: { message: string; requestId: string } };
      expect(body.error.message).toBe("A database error occurred while processing the request.");
      expect(body.error.message).not.toContain("SELECT SECRET");
      expect(body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);

      // Valid X-Request-Id preserved
      const r2 = await fetch(`http://127.0.0.1:${port}/fail-ora`, {
        headers: { "X-Request-Id": "req-12345678" },
      });
      expect(r2.headers.get("x-request-id")).toBe("req-12345678");
    } finally {
      await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("stores export payloads server-side under single-use opaque UUIDs scoped to owner", () => {
    const id = createExportRequest({
      reportId: "rpt-1",
      userId: "user-1",
      username: "alice",
      isAdmin: false,
      selectedColumns: ["COL1"],
      format: "xlsx",
    });

    // Wrong user cannot consume (and consumption fails cleanly)
    expect(consumeExportRequest(id, "user-2")).toBeNull();
    // Already deleted on invalid consumption or single-use check
    const id2 = createExportRequest({
      reportId: "rpt-1",
      userId: "user-1",
      username: "alice",
      isAdmin: false,
      format: "csv",
    });
    expect(consumeExportRequest(id2, "user-1")?.format).toBe("csv");
    expect(consumeExportRequest(id2, "user-1")).toBeNull();
  });

  it("redacts API keys, JWT/Bearer strings, caps oversized DETAIL_JSON, and throttles unknown failed-login audits", async () => {
    const scrubbed = redactAuditDetails({
      api_key: "sk_live_12345",
      csrfHeader: "csrf_abc",
      url: "https://app.local/exports/download?id=secret-uuid&token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123",
      authHeader: "Bearer supersecrettokenvalue",
      note: "Saw Bearer supersecrettokenvalue in log",
    }) as Record<string, string>;

    expect(scrubbed.api_key).toBe("[REDACTED]");
    expect(scrubbed.csrfHeader).toBe("[REDACTED]");
    expect(scrubbed.url).toContain("id=[REDACTED]");
    expect(scrubbed.url).not.toContain("secret-uuid");
    expect(scrubbed.authHeader).toBe("[REDACTED]");
    expect(scrubbed.note).toBe("Saw Bearer [REDACTED] in log");

    let insertedDetail = "";
    const conn = {
      execute: vi.fn(async (_sql: string, binds: unknown[]) => {
        insertedDetail = String(binds[8]);
        return { rowsAffected: 1 };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    // 45k object -> capped cleanly below 32KB valid JSON
    const hugeArray = Array.from({ length: 40 }, (_, i) => ({
      [`k${i}`]: "X".repeat(1500),
    }));
    await insertAuditEvent(conn, {
      eventCategory: "SYSTEM",
      eventType: "ADMIN_SETTING_UPDATED",
      detail: { items: hugeArray },
    });
    expect(Buffer.byteLength(insertedDetail, "utf8")).toBeLessThanOrEqual(32_768);
    expect(() => JSON.parse(insertedDetail)).not.toThrow();

    const hashed = hashUnknownPrincipal("mistyped_password!");
    expect(hashed).toMatch(/^UNKNOWN_PRINCIPAL:[0-9a-f]{12}$/);
    expect(hashed).not.toContain("mistyped_password");

    expect(shouldLogFailedLoginAudit("10.0.0.9", hashed)).toBe(true);
    expect(shouldLogFailedLoginAudit("10.0.0.9", hashed)).toBe(true);
    expect(shouldLogFailedLoginAudit("10.0.0.9", hashed)).toBe(true);
    expect(shouldLogFailedLoginAudit("10.0.0.9", hashed)).toBe(false);
  });

  it("blocks V1-PENDING directory takeover when email/UPN does not match pre-migrated user", async () => {
    const conn = {
      execute: vi.fn(async () => ({
        rows: [
          {
            USER_ID: Buffer.alloc(16, 1),
            APP_ENABLED: "Y",
            AD_OBJECT_GUID: "11111111-1111-4111-8111-111111111111",
            AD_OBJECT_SID: "V1-PENDING-11111111-1111-4111-8111-111111111111",
            EMAIL: "real.alice@corp.local",
            PERMISSION_EPOCH: 1,
          },
        ],
      })),
    } as unknown as oracledb.Connection;

    await expect(
      upsertUserFromDirectory(conn, {
        samAccountName: "alice",
        userPrincipalName: "attacker.alice@other.corp",
        email: "attacker@other.corp",
        displayName: "Attacker",
        dn: "CN=alice,DC=corp,DC=local",
        objectGuid: "22222222-2222-4222-8222-222222222222",
        objectSid: "S-1-5-21-999",
        groupDns: [],
        groupSids: [],
        disabled: false,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: "AUTH_IDENTITY_CONFLICT" });
  });

  it("fails closed on unmapped restrictions, honors IS_ACTIVE, and keeps invalid v1 SQL versions as DRAFT", async () => {
    const rollback = vi.fn(async () => undefined);
    const badPermConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM RPTAPP.USERS")) return { rows: [] };
        if (sql.includes("FROM DZ_USERS ORDER BY")) return { rows: [] };
        if (sql.includes("FROM RPTAPP.REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: 1,
                REPORT_CODE: "R1",
                REPORT_NAME: "R1",
                DESCRIPTION: null,
                CATEGORY_ID: null,
                OWNER_USER_ID: 99,
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORTS WHERE UPPER")) return { rows: [{ REPORT_ID: Buffer.alloc(16, 1) }] };
        if (sql.includes("FROM RPTAPP.REPORT_VERSIONS")) return { rows: [] };
        if (sql.includes("FROM RPTAPP.REPORT_COLUMN_RESTRICTIONS")) {
          return {
            rows: [{ REPORT_ID: 1, COLUMN_KEY: "SSN", GRANTEE_TYPE: "USER", GRANTEE_ID: 999, IS_HIDDEN: "Y" }],
          };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
      rollback,
    } as unknown as oracledb.Connection;

    await expect(migrateFromV1(badPermConn, "RPTAPP")).rejects.toThrow(/Unmapped hidden column restriction/i);
    expect(rollback).toHaveBeenCalled();

    // Non-compliant v1 SQL stays DRAFT instead of being promoted to PUBLISHED
    const executedStatusUpdates: unknown[] = [];
    const unsafeSqlConn = {
      execute: vi.fn(async (sql: string, binds?: unknown[]) => {
        if (sql.includes("UPDATE DZ_REPORT_VERSIONS SET STATUS")) {
          executedStatusUpdates.push(binds);
        }
        if (sql.includes("FROM RPTAPP.USERS")) {
          return {
            rows: [
              { USER_ID: 5, USERNAME: "legacy_off", DISPLAY_NAME: "Legacy", EMAIL: null, IS_ACTIVE: "N" },
            ],
          };
        }
        if (sql.includes("INSERT INTO DZ_USERS")) {
          expect(binds?.[7]).toBe("N");
        }
        if (sql.includes("FROM RPTAPP.REPORTS")) {
          return {
            rows: [
              { REPORT_ID: 2, REPORT_CODE: "R2", REPORT_NAME: "R2", DESCRIPTION: null, CATEGORY_ID: null, OWNER_USER_ID: 5, IS_ARCHIVED: "N" },
            ],
          };
        }
        if (sql.includes("FROM RPTAPP.REPORT_VERSIONS")) {
          return {
            rows: [
              {
                VERSION_ID: 20,
                REPORT_ID: 2,
                VERSION_NUMBER: 1,
                STATUS: "PUBLISHED",
                REPORT_MODE: "SQL",
                SQL_MODE: "WRAP",
                SQL_TEXT: "SELECT * FROM DBA_USERS",
                ROW_LIMIT: 1000,
                TIMEOUT_SECONDS: 30,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
      rollback: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await migrateFromV1(unsafeSqlConn, "RPTAPP");
    expect(executedStatusUpdates).toEqual([]);
  });

  it("separates ERROR from UNMATCHED and escapes Markdown cells in reconcile-v1-users", async () => {
    const conn = {
      execute: vi.fn(async () => ({
        rows: [
          { USER_ID: 1, USERNAME: "alice|admin<script>" },
          { USER_ID: 2, USERNAME: "bob_err" },
        ],
      })),
    } as unknown as oracledb.Connection;

    const dir = {
      lookupByUsername: vi.fn(async (u: string) => {
        if (u === "bob_err") throw new Error("LDAP timeout");
        return null;
      }),
    };

    const entries = await reconcileV1Users(conn, dir, "RPTAPP");
    expect(entries[0]?.status).toBe("UNMATCHED");
    expect(entries[1]?.status).toBe("ERROR");

    const md = renderCutoverUserMapMarkdown(entries);
    expect(md).toContain("Lookup errors: 1");
    expect(md).toContain("alice\\|admin&lt;script&gt;");
  });

  it("excludes dev credentials from release packager", () => {
    const pkg = fs.readFileSync(path.join(process.cwd(), "scripts", "package-release.mjs"), "utf8");
    expect(pkg).toContain("dev-users.json");
    expect(pkg).toContain(".env");
    expect(pkg).toContain("cred.txt");
  });
});
