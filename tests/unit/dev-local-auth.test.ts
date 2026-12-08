import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  LocalJsonDirectoryAdapter,
  syncDevUserRoleOverrides,
} from "../../src/server/auth/dev/localJsonDirectory.js";

const DEV_JSON_PATH = path.resolve(import.meta.dirname, "../../config/dev-users.json");

describe("Dev Local JSON Directory Adapter", () => {
  it("authenticates all 4 system user types and rejects invalid passwords", async () => {
    const adapter = new LocalJsonDirectoryAdapter(DEV_JSON_PATH);

    for (const [user, pass, role] of [
      ["sysadmin", "DevAdmin!123", "DEV_ROLE:SYS_ADMIN"],
      ["reportadmin", "DevReport!123", "DEV_ROLE:REPORT_ADMIN"],
      ["analyst", "DevUser!123", "DEV_ROLE:USER"],
      ["auditor", "DevAudit!123", "DEV_ROLE:AUDITOR"],
    ] as const) {
      const res = await adapter.authenticate(user, pass);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.user.samAccountName).toBe(user);
        expect(res.user.groupSids).toContain(role);
      }
    }

    const bad = await adapter.authenticate("sysadmin", "wrong-password");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.httpStatus).toBe(401);
    }
  });

  it("refuses to instantiate in production", () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(() => new LocalJsonDirectoryAdapter(DEV_JSON_PATH)).toThrow(/forbidden in production/i);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("syncs DEV_ROLE:* overrides into DZ_USER_ROLE_OVERRIDES", async () => {
    const roleIdRaw = Buffer.from("11111111111111111111111111111111", "hex");
    const userIdRaw = Buffer.from("22222222222222222222222222222222", "hex");
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_ROLES")) return { rows: [{ ROLE_ID: roleIdRaw }] };
      if (sql.includes("FROM DZ_USER_ROLE_OVERRIDES")) return { rows: [{ CNT: 0 }] };
      return { rowsAffected: 1 };
    });

    await syncDevUserRoleOverrides({ execute } as never, userIdRaw, ["DEV_ROLE:SYS_ADMIN"]);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_USER_ROLE_OVERRIDES"),
      expect.arrayContaining([userIdRaw, roleIdRaw])
    );
  });
});
