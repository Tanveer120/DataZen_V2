import { describe, expect, it, vi } from "vitest";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { addCardToDashboard, removeCardFromDashboard } from "../../src/server/services/dashboardService.js";
import { csrfProtection } from "../../src/server/middleware/csrf.js";
import { isAdminPermissions } from "../../src/server/middleware/authenticate.js";
import { updateRolePermissions } from "../../src/server/services/adminIdentityService.js";
import { validateAdminSql } from "../../src/server/domain/sqlmode/validator.js";
import { safeErrorMessage } from "../../src/server/db/errorMapper.js";
import { createApp } from "../../src/app.js";
import type oracledb from "oracledb";

describe("Security & Functional Fixes Verification", () => {
  it("prevents Dashboard IDOR on addCardToDashboard and removeCardFromDashboard", async () => {
    const mockConn = {
      execute: vi.fn(async () => ({ rows: [], rowsAffected: 0 })),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(
      addCardToDashboard(mockConn, {
        dashboardId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        reportId: "33333333-3333-4333-8333-333333333333",
        title: "Card",
        vizType: "TABLE",
      })
    ).rejects.toMatchObject({ statusCode: 404 });

    await expect(
      removeCardFromDashboard(
        mockConn,
        "11111111-1111-4111-8111-111111111111",
        "44444444-4444-4444-8444-444444444444",
        "22222222-2222-4222-8222-222222222222"
      )
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("blocks cross-origin POST /auth/login requests via Origin check", async () => {
    const app = express();
    app.use(cookieParser());
    app.use(csrfProtection);
    app.post("/auth/login", (_req, res) => res.status(200).send("ok"));
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const sameOriginRes = await fetch(`http://127.0.0.1:${addr.port}/auth/login`, {
        method: "POST",
        headers: { Origin: `http://127.0.0.1:${addr.port}` },
      });
      expect(sameOriginRes.status).toBe(200);

      const res = await fetch(`http://127.0.0.1:${addr.port}/auth/login`, {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code: string }).code).toBe("CSRF_REJECTED");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("returns minimal status only on unauthenticated /api/health", async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
      const body = (await res.json()) as Record<string, unknown>;
      expect(Object.keys(body)).toEqual(["status"]);
      expect(["ok", "degraded"]).toContain(body.status);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("evaluates isAdminPermissions consistently for role.manage and admin.surface", () => {
    expect(isAdminPermissions(["role.manage"])).toBe(true);
    expect(isAdminPermissions(["admin.surface", "report.create"])).toBe(true);
    expect(isAdminPermissions(["report.run"])).toBe(false);
    expect(isAdminPermissions([])).toBe(false);
    expect(isAdminPermissions(undefined)).toBe(false);
  });

  it("enforces SYS_ADMIN minimum permissions via DB role lookup even if roleCode is spoofed", async () => {
    const mockConn = {
      execute: vi.fn(async () => ({ rows: [{ ROLE_CODE: "SYS_ADMIN" }] })),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(
      updateRolePermissions(mockConn, "SPOOFED_CODE", "11111111-1111-4111-8111-111111111111", ["report.run"])
    ).rejects.toThrow(/SYS_ADMIN must retain core permission/);
  });

  it("blocks dangerous Oracle packages in validateAdminSql and sanitizes errors in production", () => {
    const res = validateAdminSql("SELECT UTL_HTTP.REQUEST('http://169.254.169.254') FROM DUAL", "WRAP");
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes("UTL_HTTP"))).toBe(true);

    expect(safeErrorMessage(new Error("ORA-00942 internal detail"), true)).toBe(
      "An unexpected error occurred while processing your request."
    );
  });
});
