import { describe, expect, it, vi } from "vitest";
import { insertAuditEvent, redactAuditDetails } from "../../src/server/services/auditService.js";
import { updateSetting } from "../../src/server/services/settingsService.js";
import { runRetentionCleanup } from "../../scripts/retention.js";
import {
  AdminAuditView,
  AdminExecutionsView,
  AdminSettingsView,
  AdminSystemView,
  AuditDetailDrawer,
} from "../../src/web/views/admin/AdminOpsViews.js";

describe("Phase 11: Audit Trail, Settings & Admin Consoles", () => {
  it("redacts secrets and bind values recursively in audit details", () => {
    const redacted = redactAuditDetails({
      reportId: "rpt-1",
      password: "MySecretPassword",
      bindParams: { dz_b0: "SSN-123-45-6789" },
      nested: {
        jwtToken: "eyJ...",
        parameters: { TENANT: "ACME" },
        safeField: "visible",
      },
    }) as Record<string, unknown>;

    expect(redacted.reportId).toBe("rpt-1");
    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.bindParams).toBe("[REDACTED]");
    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.jwtToken).toBe("[REDACTED]");
    expect(nested.parameters).toBe("[REDACTED]");
    expect(nested.safeField).toBe("visible");
  });

  it("writes redacted audit events via insertAuditEvent", async () => {
    const execute = vi.fn(async () => ({ rowsAffected: 1 }));
    const commit = vi.fn(async () => {});

    const eventId = await insertAuditEvent({ execute, commit } as never, {
      eventCategory: "EXECUTION",
      eventType: "REPORT_EXECUTED",
      actorUsername: "jdoe",
      detail: { rowCount: 25, bindParams: { b0: "secret" } },
    });

    expect(eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_AUDIT_EVENTS"),
      expect.arrayContaining([
        "EXECUTION",
        "REPORT_EXECUTED",
        "SUCCESS",
        JSON.stringify({ rowCount: 25, bindParams: "[REDACTED]" }),
      ])
    );
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("validates settings datatype and rejects unknown keys", async () => {
    const execute = vi.fn(async () => ({ rowsAffected: 1 }));
    const commit = vi.fn(async () => {});

    await expect(
      updateSetting({ execute, commit } as never, "UNKNOWN_KEY", "123", "admin")
    ).rejects.toThrow(/Unknown setting key/i);

    await expect(
      updateSetting({ execute, commit } as never, "MAX_ROWS_EXPORT", "not-a-number", "admin")
    ).rejects.toThrow(/valid number/i);

    await updateSetting({ execute, commit } as never, "MAX_ROWS_EXPORT", "250000", "admin");
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("MERGE INTO DZ_APPLICATION_SETTINGS"),
      expect.arrayContaining(["MAX_ROWS_EXPORT", "250000", "NUMBER"])
    );
  });

  it("runs retention cleanup and records RETENTION_CLEANUP_RUN audit event", async () => {
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_APPLICATION_SETTINGS")) {
        return { rows: [] };
      }
      if (sql.includes("DELETE FROM DZ_REPORT_EXECUTIONS")) return { rowsAffected: 12 };
      if (sql.includes("DELETE FROM DZ_AUDIT_EVENTS")) return { rowsAffected: 4 };
      if (sql.includes("DELETE FROM DZ_LOGIN_ATTEMPTS")) return { rowsAffected: 9 };
      return { rowsAffected: 1 };
    });
    const commit = vi.fn(async () => {});

    const result = await runRetentionCleanup({ execute, commit } as never);
    expect(result).toEqual({
      executionsDeleted: 12,
      auditDeleted: 4,
      loginAttemptsDeleted: 9,
      sessionsDeleted: 1,
      downloadTokensDeleted: 1,
    });
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_AUDIT_EVENTS"),
      expect.arrayContaining(["SYSTEM", "RETENTION_CLEANUP_RUN"])
    );
  });

  it("renders AdminAuditView, AuditDetailDrawer, AdminExecutionsView, AdminSettingsView, and AdminSystemView", () => {
    const auditHtml = String(
      AdminAuditView({
        events: [
          {
            eventId: "ev-1",
            occurredAt: "2026-12-03T10:00:00.000Z",
            eventCategory: "AUTH",
            eventType: "AUTH_LOGIN_SUCCESS",
            outcome: "SUCCESS",
            actorUserId: null,
            actorUsername: "jdoe<script>",
            targetType: null,
            targetId: null,
            targetLabel: null,
            detailJson: null,
            requestId: "req-1",
            ipAddress: "10.0.0.5",
          },
        ],
        filter: {},
      })
    );
    expect(auditHtml).toContain("Audit Trail");
    expect(auditHtml).toContain("jdoe&lt;script>");

    const drawerHtml = String(
      AuditDetailDrawer({
        event: {
          eventId: "ev-1",
          occurredAt: "2026-12-03T10:00:00.000Z",
          eventCategory: "AUTH",
          eventType: "AUTH_LOGIN_SUCCESS",
          outcome: "SUCCESS",
          actorUserId: null,
          actorUsername: "jdoe",
          targetType: null,
          targetId: null,
          targetLabel: null,
          detailJson: JSON.stringify({ ok: true }),
          requestId: "req-1",
          ipAddress: "10.0.0.5",
        },
      })
    );
    expect(drawerHtml).toContain("Copy as JSON");

    const execHtml = String(
      AdminExecutionsView({
        executions: [],
        stats: { totalRuns: 10, successCount: 9, errorCount: 1, p50Ms: 35, p95Ms: 120 },
      })
    );
    expect(execHtml).toContain("p50 Latency");
    expect(execHtml).toContain("120 ms");

    const setHtml = String(
      AdminSettingsView({
        settings: [
          {
            key: "MAX_ROWS_EXPORT",
            value: "500000",
            datatype: "NUMBER",
            description: "Max export rows",
            isEnvOnly: false,
            updatedAt: null,
            updatedBy: null,
          },
        ],
      })
    );
    expect(setHtml).toContain("MAX_ROWS_EXPORT");

    const sysHtml = String(
      AdminSystemView({
        status: {
          oracleOk: true,
          oracleLatencyMs: 4,
          pool: { open: 4, inUse: 1, available: 3 },
          ad: { urlConfigured: true, baseDn: "DC=corp,DC=local", tlsRejectUnauthorized: true },
          migrations: [{ version: "V0013", appliedAt: "2026-12-03T10:00:00.000Z" }],
          memoryRssMb: 95,
          uptimeSec: 3600,
        },
      })
    );
    expect(sysHtml).toContain("Oracle Thin-Mode Pool");
    expect(sysHtml).toContain("V0013");
  });
});
