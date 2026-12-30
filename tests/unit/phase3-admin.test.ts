import { describe, it, expect, vi, beforeAll } from "vitest";
import type { Request, Response } from "express";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 3 — Admin Identity, Self/Last-Admin Protection, RBAC & XSS", () => {
  it("prevents an administrator from disabling their own account", async () => {
    const { setUserAccessEnabled } = await import("../../src/server/services/adminIdentityService.js");
    const fakeConn = { execute: vi.fn(), commit: vi.fn() };
    await expect(
      setUserAccessEnabled(fakeConn as never, "user-1", "user-1", false)
    ).rejects.toThrow(/cannot disable your own account/i);
  });

  it("protects the last active system administrator from being disabled", async () => {
    const { setUserAccessEnabled } = await import("../../src/server/services/adminIdentityService.js");
    const admin1 = "11111111-1111-4111-8111-111111111111";
    const admin2 = "22222222-2222-4222-8222-222222222222";
    const fakeConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_USERS WHERE USER_ID = :1")) {
          return { rows: [{ USER_ID: Buffer.from("22222222222242228222222222222222", "hex"), SAM_ACCOUNT_NAME: "admin2", APP_ENABLED: "Y" }] };
        }
        if (sql.includes("WHERE u.USER_ID = :1")) return { rows: [{ CNT: 1 }] };
        if (sql.includes("COUNT(DISTINCT u.USER_ID)")) return { rows: [{ CNT: 0 }] };
        return { rows: [], rowsAffected: 1 };
      }),
      commit: vi.fn(),
    };
    await expect(
      setUserAccessEnabled(fakeConn as never, admin1, admin2, false, undefined, { actorPermissions: ["user.manage", "role.manage"] })
    ).rejects.toThrow(/last active system administrator/i);
  });

  it("prevents stripping core permissions from SYS_ADMIN", async () => {
    const { updateRolePermissions } = await import("../../src/server/services/adminIdentityService.js");
    const fakeConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
                ROLE_CODE: "SYS_ADMIN",
                IS_SYSTEM: "Y",
                IS_ACTIVE: "Y",
                PERMISSION_CODE: "role.manage",
              },
            ],
          };
        }
        return { rows: [] };
      }),
      commit: vi.fn(),
    };
    await expect(
      updateRolePermissions(fakeConn as never, "SYS_ADMIN", "01234567-89ab-cdef-0123-456789abcdef", ["report.run"])
    ).rejects.toThrow(/SYS_ADMIN must retain core permission/);
  });

  it("validates AD group SID format on mapping save", async () => {
    const { saveGroupMapping } = await import("../../src/server/services/adminIdentityService.js");
    const fakeConn = { execute: vi.fn(), commit: vi.fn() };
    await expect(
      saveGroupMapping(fakeConn as never, {
        adGroupSid: "not-a-sid",
        adGroupName: "Bad",
        roleId: "01234567-89ab-cdef-0123-456789abcdef",
        actorId: "01234567-89ab-cdef-0123-456789abcdef",
      })
    ).rejects.toThrow(/Invalid AD Group SID/);
  });

  it("enforces authorize() RBAC guard on admin permissions", async () => {
    const { authorize } = await import("../../src/server/middleware/authenticate.js");
    const guard = authorize("user.manage");
    const next = vi.fn();

    expect(() =>
      guard(
        { auth: { userId: "1", sessionId: "2", username: "u", displayName: "U", permissions: ["report.run"], csrfToken: "" } } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/Missing permission: user\.manage/);
  });

  it("auto-escapes XSS in AdminUsersView", async () => {
    const { AdminUsersView } = await import("../../src/web/views/admin/AdminUsersView.js");
    const html = String(
      AdminUsersView({
        users: [
          {
            userId: "u1",
            samAccountName: "<script>alert(1)</script>",
            displayName: "<img src=x onerror=alert(1)>",
            email: null,
            department: "<svg onload=alert(1)>",
            title: null,
            appEnabled: true,
            appDisabledReason: null,
            lastLoginAt: null,
          },
        ],
      })
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload");
  });
});
