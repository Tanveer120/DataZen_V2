import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import cookieParser from "cookie-parser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type oracledb from "oracledb";
import { isDataAdminPermissions } from "../../src/server/middleware/authenticate.js";
import { signAccessToken } from "../../src/server/auth/jwt.js";
import { COOKIE_AT } from "../../src/server/auth/cookies.js";
import { clearAllSessionCache, setCachedSession } from "../../src/server/auth/permissions.js";
import { createDashboardsRouter } from "../../src/web/routes/dashboards.js";
import { createExecutionApiRouter } from "../../src/api/executionRoutes.js";
import {
  addCardToDashboard,
  createDashboard,
  getDashboardWithCards,
} from "../../src/server/services/dashboardService.js";
import { registerInFlight, unregisterInFlight } from "../../src/server/services/executionTracker.js";
import { uuidToRaw } from "../../src/server/db/raw.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "0123456789abcdef".repeat(4);
  process.env.DOWNLOAD_TOKEN_SECRET = "fedcba9876543210".repeat(4);
});

afterEach(() => {
  clearAllSessionCache();
});

describe("Phase 3 Audit Remediation — Role Separation & Dashboard ACLs", () => {
  it("never grants unrestricted data bypass from admin.surface alone", () => {
    expect(isDataAdminPermissions(["admin.surface", "report.create", "report.run"])).toBe(false);
    expect(isDataAdminPermissions(["audit.view", "execution.view.all", "admin.surface"])).toBe(false);
    expect(isDataAdminPermissions(["report.access.all"])).toBe(true);
    expect(isDataAdminPermissions(["role.manage"])).toBe(true);
  });

  it("blocks AUDITOR / users missing report.run from accessing /dashboards", async () => {
    const app = express();
    app.use(cookieParser());
    app.use(createDashboardsRouter());
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const sid = "77777777-7777-4777-8777-777777777777";
    const auditorJwt = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid,
      ep: 1,
      sam: "auditor_user",
      name: "Auditor",
      perm: ["audit.view", "execution.view.all", "admin.surface"],
    });
    setCachedSession(sid, {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["audit.view", "execution.view.all", "admin.surface"],
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/dashboards`, {
        headers: { Cookie: `${COOKIE_AT}=${auditorJwt}` },
      });
      expect(res.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("enforces report existence and per-report canRun grants on addCardToDashboard and redacts cards in getDashboardWithCards", async () => {
    const dashId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";
    const restrictedReportId = "33333333-3333-4333-8333-333333333333";
    const allowedReportId = "44444444-4444-4444-8444-444444444444";

    const addConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_DASHBOARDS WHERE DASHBOARD_ID")) {
          return { rows: [{ DASHBOARD_ID: uuidToRaw(dashId) }] };
        }
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(restrictedReportId),
                OWNER_USER_ID: Buffer.alloc(16, 8),
                IS_RESTRICTED: "Y",
                IS_ARCHIVED: "N",
                REPORT_NAME: "Executive Compensation",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_PERMISSIONS")) {
          // Only another user has CAN_RUN -> target user denied
          return {
            rows: [
              {
                PERMISSION_ID: Buffer.alloc(16, 1),
                REPORT_ID: uuidToRaw(restrictedReportId),
                GRANTEE_TYPE: "USER",
                GRANTEE_ID: Buffer.alloc(16, 9),
                CAN_RUN: "Y",
                CAN_EXPORT: "N",
                CAN_EDIT: "N",
              },
            ],
          };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(
      addCardToDashboard(addConn, {
        dashboardId: dashId,
        userId,
        reportId: restrictedReportId,
        title: "",
        vizType: "TABLE",
        roleIds: [],
        isAdmin: false,
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Defaults dashboards to private (IS_SHARED = 'N')
    const createExec = vi.fn(async () => ({ rowsAffected: 1 }));
    await createDashboard(
      { execute: createExec, commit: vi.fn(async () => undefined) } as unknown as oracledb.Connection,
      { userId, title: "My Ops" }
    );
    expect(createExec).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_DASHBOARDS"),
      expect.arrayContaining(["My Ops", "N"])
    );

    // Filters inaccessible report cards from shared dashboard view
    const viewConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_DASHBOARDS")) {
          return {
            rows: [
              {
                DASHBOARD_ID: uuidToRaw(dashId),
                TITLE: "Shared",
                DESCRIPTION: null,
                OWNER_USER_ID: uuidToRaw(userId),
                IS_SHARED: "Y",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_DASHBOARD_CARDS c")) {
          return {
            rows: [
              {
                CARD_ID: Buffer.alloc(16, 1),
                DASHBOARD_ID: uuidToRaw(dashId),
                REPORT_ID: uuidToRaw(restrictedReportId),
                REPORT_NAME: "Restricted Secret Report",
                IS_RESTRICTED: "Y",
                TITLE: "Secret",
                VIZ_TYPE: "TABLE",
                X_COLUMN: null,
                Y_COLUMN: null,
                COL_SPAN: 1,
                DISPLAY_ORDER: 1,
              },
              {
                CARD_ID: Buffer.alloc(16, 2),
                DASHBOARD_ID: uuidToRaw(dashId),
                REPORT_ID: uuidToRaw(allowedReportId),
                REPORT_NAME: "Public Metrics",
                IS_RESTRICTED: "N",
                TITLE: "Public",
                VIZ_TYPE: "KPI",
                X_COLUMN: null,
                Y_COLUMN: null,
                COL_SPAN: 1,
                DISPLAY_ORDER: 2,
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_PERMISSIONS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(restrictedReportId),
                GRANTEE_TYPE: "USER",
                GRANTEE_ID: Buffer.alloc(16, 9),
                CAN_RUN: "Y",
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    const dash = await getDashboardWithCards(viewConn, dashId, userId, { roleIds: [], isAdmin: false });
    expect(dash.cards.map((c) => c.reportId)).toEqual([allowedReportId]);
  });

  it("blocks execution.view.all (AUDITOR) from cancelling another user's execution, requiring execution.cancel.all", async () => {
    const app = express();
    app.use(cookieParser());
    app.use(createExecutionApiRouter());
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const execId = "99999999-9999-4999-8999-999999999999";
    const breakFn = vi.fn(async () => undefined);
    registerInFlight({
      executionId: execId,
      userId: "other-user-id",
      conn: { break: breakFn } as never,
      deadlineMs: Date.now() + 60_000,
      cancelled: false,
      broken: false,
    });

    const auditorSid = "88888888-8888-4888-8888-888888888888";
    const auditorJwt = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid: auditorSid,
      ep: 1,
      sam: "auditor",
      name: "Auditor",
      perm: ["audit.view", "execution.view.all"],
    });
    setCachedSession(auditorSid, {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["audit.view", "execution.view.all"],
    });

    const cancelSid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const cancelJwt = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid: cancelSid,
      ep: 1,
      sam: "rptadmin",
      name: "Report Admin",
      perm: ["report.run", "execution.cancel.all"],
    });
    setCachedSession(cancelSid, {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["report.run", "execution.cancel.all"],
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const denyRes = await fetch(`http://127.0.0.1:${addr.port}/api/v1/executions/${execId}/cancel`, {
        method: "POST",
        headers: { Cookie: `${COOKIE_AT}=${auditorJwt}` },
      });
      expect(denyRes.status).toBe(403);
      expect(breakFn).not.toHaveBeenCalled();

      const okRes = await fetch(`http://127.0.0.1:${addr.port}/api/v1/executions/${execId}/cancel`, {
        method: "POST",
        headers: { Cookie: `${COOKIE_AT}=${cancelJwt}` },
      });
      expect(okRes.status).toBe(200);
      expect(breakFn).toHaveBeenCalledTimes(1);
    } finally {
      unregisterInFlight(execId);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("removes admin.surface from AUDITOR in S0001 seed and V0017 migration", () => {
    const seedSql = fs.readFileSync(path.resolve("database/seeds/S0001__roles_permissions.sql"), "utf8");
    const auditorSection = seedSql.slice(seedSql.indexOf("-- AUDITOR"));
    expect(auditorSection).not.toContain("admin.surface");

    const v17Sql = fs.readFileSync(path.resolve("database/migrations/V0017__phase3_role_separation.sql"), "utf8");
    expect(v17Sql).toContain("report.access.all");
    expect(v17Sql).toContain("execution.cancel.all");
    expect(v17Sql).toContain("DELETE FROM DZ_ROLE_PERMISSIONS");
  });
});
