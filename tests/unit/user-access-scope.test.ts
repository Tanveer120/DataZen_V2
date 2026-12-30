import { describe, expect, it } from "vitest";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { AppShell } from "../../src/web/views/layouts/AppShell.js";
import { DashboardView } from "../../src/web/views/DashboardView.js";
import { createBrowseRouter } from "../../src/web/routes/browse.js";
import { signAccessToken } from "../../src/server/auth/jwt.js";
import { COOKIE_AT } from "../../src/server/auth/cookies.js";
import { setCachedSession, clearAllSessionCache } from "../../src/server/auth/permissions.js";

describe("Normal User Access Scope", () => {
  it("hides Administration and Browse Data and keeps only one Dashboard link for normal users", () => {
    const userHtml = String(
      AppShell({
        title: "Reports",
        username: "user_dev",
        permissions: ["report.run"],
      })
    );
    expect(userHtml).not.toContain("Administration");
    expect(userHtml).not.toContain("/admin/datasources");
    expect(userHtml).not.toContain("/admin/reports");
    expect(userHtml).not.toContain("/admin/users");
    expect(userHtml).not.toContain("/admin/audit");
    expect(userHtml).not.toContain("Browse Data");
    expect(userHtml).not.toContain('href="/dashboards"');
    expect(userHtml).not.toContain("<span>Dashboard</span>");
    expect(userHtml).toContain("<span>Home</span>");

    const adminHtml = String(
      AppShell({
        title: "Reports",
        username: "sysadmin_dev",
        permissions: ["admin.surface", "report.create", "datasource.manage"],
      })
    );
    expect(adminHtml).toContain("Administration");
    expect(adminHtml).toContain("Browse Data");
    expect(adminHtml).toContain("<span>Dashboard</span>");
  });

  it("hides Browse Data card in DashboardView for normal users", () => {
    const html = String(
      DashboardView({
        username: "user_dev",
        permissions: ["report.run"],
        status: {
          oracleOk: true,
          oracleLatencyMs: 2,
          pool: { open: 1, inUse: 0, available: 1 },
          ad: { urlConfigured: false, baseDn: "", tlsRejectUnauthorized: true },
          migrations: [],
          memoryRssMb: 100,
          uptimeSec: 10,
        },
        recentReports: [],
      })
    );
    expect(html).not.toContain("Browse Data");
    expect(html).not.toContain('href="/dashboards"');
    expect(html).toContain("Reports");
    expect(html).toContain("My Templates");
    expect(html).toContain("Execution History");
  });

  it("blocks normal users from /browse with 403 Forbidden", async () => {
    const app = express();
    app.use(cookieParser());
    app.use(createBrowseRouter());
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const userToken = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid: "22222222-2222-4222-8222-222222222222",
      ep: 1,
      sam: "user_dev",
      name: "Dev Standard User",
      perm: ["report.run"],
    });
    setCachedSession("22222222-2222-4222-8222-222222222222", {
      appEnabled: true,
      directoryDisabled: false,
      revoked: false,
      expiresAtMs: Date.now() + 60_000,
      permissionEpoch: 1,
      permissions: ["report.run"],
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/browse`, {
        headers: { Cookie: `${COOKIE_AT}=${userToken}` },
      });
      expect(res.status).toBe(403);
    } finally {
      clearAllSessionCache();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
