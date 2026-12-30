import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type oracledb from "oracledb";
import { shouldRunSeedFile, acquireSessionMigrationLock } from "../../database/migrate.js";
import { runRetentionCleanup } from "../../scripts/retention.js";
import { updateSetting, setMaintenanceMode } from "../../src/server/services/settingsService.js";
import { AdminSettingsView, AuditDetailDrawer } from "../../src/web/views/admin/AdminOpsViews.js";

describe("Phase 7 Audit Remediation — Immutability Triggers, Migration Locks, Retention & Ops UI", () => {
  it("tracks seeds once via ledger unless --reseed is set and acquires DBMS_LOCK when permitted", async () => {
    const ledger = new Map<string, string>([["S0001__roles_permissions.sql", "abc123"]]);
    expect(shouldRunSeedFile("S0001__roles_permissions.sql", "abc123", ledger, false)).toBe(false);
    expect(shouldRunSeedFile("S0001__roles_permissions.sql", "abc123", ledger, true)).toBe(true);
    expect(shouldRunSeedFile("S0004__new_seed.sql", "def456", ledger, false)).toBe(true);

    const connDbmsLock = {
      execute: vi.fn(async () => ({ outBinds: { HANDLE: "LOCK_H1", CODE: 0 } })),
    } as unknown as oracledb.Connection;
    const handle = await acquireSessionMigrationLock(connDbmsLock);
    expect(handle).toBe("LOCK_H1");
  });

  it("enforces integer setting bounds and preserves other admins during setMaintenanceMode", async () => {
    const conn = {
      execute: vi.fn(async () => ({ rowsAffected: 1 })),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    // Decimals, scientific notation, negatives, and below-floor integers rejected
    await expect(updateSetting(conn, "AUDIT_ARTIFACT_RETENTION_DAYS", "0.0001", "admin")).rejects.toThrow(/integer/i);
    await expect(updateSetting(conn, "AUDIT_ARTIFACT_RETENTION_DAYS", "1e-9", "admin")).rejects.toThrow(/integer/i);
    await expect(updateSetting(conn, "AUDIT_RETENTION_DAYS", "30", "admin")).rejects.toThrow(/between 90 and 3650/i);
    await expect(updateSetting(conn, "EXECUTION_RETENTION_DAYS", "2", "admin")).rejects.toThrow(/between 7 and 3650/i);
    await expect(updateSetting(conn, "AUDIT_ARTIFACT_RETENTION_DAYS", "0", "admin")).resolves.toBeUndefined();

    const adminId = "11111111-1111-4111-8111-111111111111";
    const capturedSqls: string[] = [];
    const maintConn = {
      execute: vi.fn(async (sql: string) => {
        capturedSqls.push(sql);
        return { rowsAffected: 2 };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await setMaintenanceMode(maintConn, true, adminId, "sysadmin");
    const sessionUpdateSql = capturedSqls.find((s) => s.includes("UPDATE DZ_USER_SESSIONS"));
    expect(sessionUpdateSql).toContain('NOT LIKE \'%"admin.surface"%\'');
    expect(sessionUpdateSql).toContain("DZ_USER_ROLE_OVERRIDES");
  });

  it("uses OCCURRED_AT on DZ_LOGIN_ATTEMPTS, clamps floors, and commits each retention delete independently", async () => {
    const ops: string[] = [];
    const conn = {
      execute: vi.fn(async (sql: string, binds?: unknown[]) => {
        ops.push(`exec:${sql.trim().split(/\s+/).slice(0, 4).join(" ")}:${JSON.stringify(binds ?? [])}`);
        if (sql.includes("FROM DZ_APPLICATION_SETTINGS")) {
          return {
            rows: [
              { SETTING_KEY: "EXECUTION_RETENTION_DAYS", SETTING_VALUE: "1", DATATYPE: "NUMBER", DESCRIPTION: "", IS_ENV_ONLY: "N", UPDATED_AT: null, UPDATED_BY: null },
              { SETTING_KEY: "AUDIT_RETENTION_DAYS", SETTING_VALUE: "5", DATATYPE: "NUMBER", DESCRIPTION: "", IS_ENV_ONLY: "N", UPDATED_AT: null, UPDATED_BY: null },
              { SETTING_KEY: "LOGIN_ATTEMPT_RETENTION_DAYS", SETTING_VALUE: "2", DATATYPE: "NUMBER", DESCRIPTION: "", IS_ENV_ONLY: "N", UPDATED_AT: null, UPDATED_BY: null },
            ],
          };
        }
        return { rowsAffected: 1 };
      }),
      commit: vi.fn(async () => {
        ops.push("commit");
      }),
    } as unknown as oracledb.Connection;

    await runRetentionCleanup(conn);
    // Clamped floors: exec >= 7, audit >= 90, login >= 30 (using OCCURRED_AT, not ATTEMPTED_AT)
    const execLine = ops.find((o) => o.includes("DZ_REPORT_EXECUTIONS"))!;
    const auditLine = ops.find((o) => o.includes("DZ_AUDIT_EVENTS"))!;
    const loginLine = ops.find((o) => o.includes("DZ_LOGIN_ATTEMPTS"))!;
    expect(execLine).toContain("[7]");
    expect(auditLine).toContain("[90]");
    expect(loginLine).toContain("[30]");
    expect(JSON.stringify(ops)).not.toContain("ATTEMPTED_AT");
    // Expect independent commit after each of the 3 deletes + 1 audit event commit >= 4
    expect(ops.filter((o) => o === "commit").length).toBeGreaterThanOrEqual(4);
  });

  it("avoids double-escaping input values in AdminSettingsView and handles malformed JSON in AuditDetailDrawer", () => {
    const html = String(
      AdminSettingsView({
        settings: [
          {
            key: "MAINTENANCE_BANNER",
            value: 'Notice "A & B"',
            datatype: "STRING",
            description: "Banner",
            isEnvOnly: false,
            updatedAt: null,
            updatedBy: null,
          },
        ],
      })
    );
    expect(html).toContain('value="Notice &#34;A & B&#34;"');
    expect(html).not.toContain("&amp;quot;");
    expect(html).not.toContain("&amp;amp;");

    const drawerHtml = String(
      AuditDetailDrawer({
        event: {
          eventId: "ev-bad",
          occurredAt: "2026-12-30T10:00:00Z",
          eventCategory: "SYSTEM",
          eventType: "CORRUPT_DETAIL",
          outcome: "ERROR",
          actorUserId: null,
          actorUsername: "system",
          targetType: null,
          targetId: null,
          targetLabel: null,
          detailJson: "{not valid json",
          requestId: null,
          ipAddress: null,
        },
      })
    );
    expect(drawerHtml).toContain("{not valid json");
  });

  it("contains V0020 immutability triggers covering ARCHIVED finality and child compound triggers", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "database", "migrations", "V0020__phase7_immutability_and_locks.sql"),
      "utf8"
    );
    expect(sql).toContain("DZ_IMMUTABILITY_CTX");
    expect(sql).toContain("DBMS_LOB.COMPARE");
    expect(sql).toContain("DZ_RCOL_IMMUTABLE_TRG");
    expect(sql).toContain("DZ_RFF_IMMUTABLE_TRG");
    expect(sql).toContain("DZ_RPARAM_IMMUTABLE_TRG");
  });
});
