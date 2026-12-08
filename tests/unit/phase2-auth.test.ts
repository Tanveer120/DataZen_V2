import { describe, it, expect, vi, beforeAll } from "vitest";
import type { Request, Response } from "express";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 2 — Sessions, CSRF, Open-Redirect & Pre-Bind Throttle", () => {
  it("signs and verifies JWT access tokens and rejects tampered tokens", async () => {
    const { signAccessToken, verifyAccessToken } = await import("../../src/server/auth/jwt.js");
    const token = signAccessToken({
      sub: "user-1",
      sid: "sess-1",
      ep: 1,
      sam: "jsmith",
      name: "John Smith",
      perm: ["report.run"],
    });
    const claims = verifyAccessToken(token);
    expect(claims?.sub).toBe("user-1");
    expect(claims?.perm).toEqual(["report.run"]);
    expect(verifyAccessToken(token + "tamper")).toBeNull();
  }, 15_000);

  it("rejects open-redirect targets in sanitizeNextUrl", async () => {
    const { sanitizeNextUrl } = await import("../../src/web/routes/auth.js");
    expect(sanitizeNextUrl("/reports/12?tab=run")).toBe("/reports/12?tab=run");
    expect(sanitizeNextUrl("//evil.com")).toBe("/");
    expect(sanitizeNextUrl("https://evil.com")).toBe("/");
    expect(sanitizeNextUrl("/\\evil.com")).toBe("/");
    expect(sanitizeNextUrl(undefined)).toBe("/");
  }, 15_000);

  it("enforces double-submit CSRF on mutating requests", async () => {
    const { csrfProtection } = await import("../../src/server/middleware/csrf.js");
    const next = vi.fn();

    // GET bypasses CSRF
    csrfProtection({ method: "GET", path: "/reports" } as Request, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);

    // POST without header throws 403 CSRF_REJECTED
    expect(() =>
      csrfProtection(
        { method: "POST", path: "/reports/1/execute", cookies: { dz_csrf: "abc" }, headers: {} } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/CSRF/);

    // POST with matching header passes
    csrfProtection(
      {
        method: "POST",
        path: "/reports/1/execute",
        cookies: { dz_csrf: "token123" },
        headers: { "x-dz-csrf": "token123" },
      } as unknown as Request,
      {} as Response,
      next
    );
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("blocks 6th bad login attempt before ever calling AD bind", async () => {
    const { loginWithDirectory } = await import("../../src/server/services/authService.js");
    const fakeDir = { authenticate: vi.fn() };
    const fakeConn = {
      execute: vi.fn().mockResolvedValue({ rows: [{ CNT: 5 }] }),
      commit: vi.fn().mockResolvedValue(undefined),
    };

    await expect(
      loginWithDirectory(fakeConn as never, fakeDir, "jsmith", "wrong", { ipAddress: "10.0.0.5" })
    ).rejects.toThrow(/Too many failed attempts/);

    expect(fakeDir.authenticate).not.toHaveBeenCalled();
  });
});
