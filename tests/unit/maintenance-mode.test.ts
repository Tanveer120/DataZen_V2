import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { signAccessToken } from "../../src/server/auth/jwt.js";
import { COOKIE_AT } from "../../src/server/auth/cookies.js";
import { setCachedSession, clearAllSessionCache } from "../../src/server/auth/permissions.js";
import { authenticateApi, authenticatePage } from "../../src/server/middleware/authenticate.js";
import {
  isMaintenanceMode,
  setMaintenanceMode,
  setMaintenanceModeCache,
} from "../../src/server/services/settingsService.js";
import { loginWithDirectory } from "../../src/server/services/authService.js";
import { AdminSystemView } from "../../src/web/views/admin/AdminOpsViews.js";
import { LoginView } from "../../src/web/views/LoginView.js";
import { uuidToRaw } from "../../src/server/db/raw.js";
import type oracledb from "oracledb";
import type { DirectoryPort } from "../../src/server/auth/ad/authenticate.js";

describe("Maintenance Mode", () => {
  afterEach(() => {
    setMaintenanceModeCache(false);
    clearAllSessionCache();
  });

  it("logs out non-admin users immediately on page and API requests while allowing admins", async () => {
    const app = express();
    app.use(cookieParser());
    app.get("/page", authenticatePage, (_req, res) => res.status(200).send("ok"));
    app.get("/api/data", authenticateApi, (_req, res) => res.status(200).json({ ok: true }));
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const userToken = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid: "22222222-2222-4222-8222-222222222222",
      ep: 1,
      sam: "jdoe",
      name: "Jane Doe",
      perm: ["report.run"],
    });
    const adminToken = signAccessToken({
      sub: "33333333-3333-4333-8333-333333333333",
      sid: "44444444-4444-4444-8444-444444444444",
      ep: 1,
      sam: "sysadmin",
      name: "System Admin",
      perm: ["admin.surface", "report.run"],
    });

    setCachedSession("22222222-2222-4222-8222-222222222222", {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["report.run"],
    });
    setCachedSession("44444444-4444-4444-8444-444444444444", {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["admin.surface", "report.run"],
    });

    setMaintenanceModeCache(true);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // Non-admin page request -> redirected to /login?reason=maintenance and cookies cleared
      const userPageRes = await fetch(`${base}/page`, {
        headers: { Cookie: `${COOKIE_AT}=${userToken}` },
        redirect: "manual",
      });
      expect(userPageRes.status).toBe(302);
      expect(userPageRes.headers.get("location")).toBe("/login?reason=maintenance");

      // Non-admin API request -> 401 MAINTENANCE_MODE
      const userApiRes = await fetch(`${base}/api/data`, {
        headers: { Cookie: `${COOKIE_AT}=${userToken}` },
      });
      expect(userApiRes.status).toBe(401);
      expect(((await userApiRes.json()) as { code: string }).code).toBe("MAINTENANCE_MODE");

      // Admin requests continue to succeed
      const adminPageRes = await fetch(`${base}/page`, {
        headers: { Cookie: `${COOKIE_AT}=${adminToken}` },
        redirect: "manual",
      });
      expect(adminPageRes.status).toBe(200);
      const adminApiRes = await fetch(`${base}/api/data`, {
        headers: { Cookie: `${COOKIE_AT}=${adminToken}` },
      });
      expect(adminApiRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("blocks non-admin logins during maintenance mode", async () => {
    setMaintenanceModeCache(true);
    const userIdRaw = uuidToRaw("11111111-1111-4111-8111-111111111111");
    const mockDir: DirectoryPort = {
      authenticate: vi.fn(async () => ({
        ok: true as const,
        user: {
          samAccountName: "jdoe",
          displayName: "Jane Doe",
          email: "jdoe@corp.local",
          dn: "CN=Jane,DC=corp,DC=local",
          objectSid: "S-1-5-21-100",
          groupSids: ["S-1-5-21-200"],
        },
      })),
    };
    const mockConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("DZ_LOGIN_ATTEMPTS") && sql.includes("COUNT")) {
          return { rows: [{ CNT: 0 }] };
        }
        if (sql.includes("FROM DZ_USERS")) {
          return { rows: [{ USER_ID: userIdRaw, SAM_ACCOUNT_NAME: "jdoe", DISPLAY_NAME: "Jane Doe", APP_ENABLED: "Y" }] };
        }
        if (sql.includes("DZ_AD_GROUP_ROLE_MAPPINGS")) {
          return { rows: [{ ROLE_CODE: "VIEWER", PERM_CODE: "report.run" }] };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(
      loginWithDirectory(mockConn, mockDir, "jdoe", "secret", { ipAddress: "127.0.0.1" })
    ).rejects.toMatchObject({ code: "MAINTENANCE_MODE", statusCode: 403 });
  });

  it("revokes active non-admin sessions when enabling maintenance mode and clears cache when disabling", async () => {
    const adminId = "33333333-3333-4333-8333-333333333333";
    const executedSql: string[] = [];
    const mockConn = {
      execute: vi.fn(async (sql: string) => {
        executedSql.push(sql);
        return { rowsAffected: 2 };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    const enabledRes = await setMaintenanceMode(mockConn, true, adminId, "sysadmin");
    expect(isMaintenanceMode()).toBe(true);
    expect(enabledRes.revokedCount).toBe(2);
    expect(executedSql.some((s) => s.includes("UPDATE DZ_USER_SESSIONS") && s.includes("MAINTENANCE_MODE"))).toBe(true);
    const mergeSql = executedSql.find((s) => s.includes("MERGE INTO DZ_APPLICATION_SETTINGS")) ?? "";
    expect(mergeSql.match(/:\d+/g)?.length).toBe(5);

    await setMaintenanceMode(mockConn, false, adminId, "sysadmin");
    expect(isMaintenanceMode()).toBe(false);
  });

  it("renders Maintenance Mode controls in AdminSystemView and notice in LoginView", () => {
    const sysHtml = String(
      AdminSystemView({
        maintenanceMode: true,
        status: {
          oracleOk: true,
          oracleLatencyMs: 2,
          pool: { open: 2, inUse: 0, available: 2 },
          ad: { urlConfigured: false, baseDn: "", tlsRejectUnauthorized: true },
          migrations: [],
          memoryRssMb: 100,
          uptimeSec: 10,
        },
      })
    );
    expect(sysHtml).toContain("MAINTENANCE ACTIVE");
    expect(sysHtml).toContain("Disable Maintenance Mode (Go Live)");

    const loginHtml = String(LoginView({ reason: "maintenance", maintenanceMode: true }));
    expect(loginHtml).toContain("Maintenance Mode. Only administrators can sign in.");
  });
});
