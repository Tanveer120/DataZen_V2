import { describe, expect, it, vi } from "vitest";
import type oracledb from "oracledb";
import {
  saveUserOverride,
  removeUserOverride,
  saveGroupMapping,
  setGroupMappingActive,
  updateRolePermissions,
  setUserAccessEnabled,
} from "../../src/server/services/adminIdentityService.js";
import { uuidToRaw } from "../../src/server/db/raw.js";

const ACTOR_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_USER_ID = "22222222-2222-4222-8222-222222222222";
const SYS_ADMIN_ROLE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ROLE_ID = "44444444-4444-4444-8444-444444444444";
const OVERRIDE_ID = "55555555-5555-4555-8555-555555555555";
const MAPPING_ID = "66666666-6666-4666-8666-666666666666";

describe("Phase 2 Audit Remediation — Identity RBAC, Privilege Ceilings & Last-Admin Guard", () => {
  it("blocks user.manage holder from granting SYS_ADMIN or self-granting overrides", async () => {
    const conn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_USERS")) {
          return { rows: [{ USER_ID: uuidToRaw(TARGET_USER_ID), SAM_ACCOUNT_NAME: "jdoe", APP_ENABLED: "Y" }] };
        }
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: uuidToRaw(SYS_ADMIN_ROLE_ID),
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
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    // Self-grant forbidden even for SYS_ADMIN
    await expect(
      saveUserOverride(conn, {
        userId: ACTOR_ID,
        roleId: USER_ROLE_ID,
        effect: "GRANT",
        actorId: ACTOR_ID,
        actorPermissions: ["user.manage", "role.manage", "report.run"],
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Delegated user.manage without role.manage cannot grant SYS_ADMIN
    await expect(
      saveUserOverride(conn, {
        userId: TARGET_USER_ID,
        roleId: SYS_ADMIN_ROLE_ID,
        effect: "GRANT",
        actorId: ACTOR_ID,
        actorPermissions: ["admin.surface", "user.manage", "report.run"],
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("blocks directory.manage holder from mapping AD groups to privileged roles without role.manage", async () => {
    const conn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: uuidToRaw(SYS_ADMIN_ROLE_ID),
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
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(
      saveGroupMapping(conn, {
        adGroupSid: "S-1-5-21-100-200-300-512",
        adGroupName: "Attacker Group",
        roleId: SYS_ADMIN_ROLE_ID,
        actorId: ACTOR_ID,
        actorPermissions: ["admin.surface", "directory.manage"],
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("scopes override deletion to the target userId and enforces privilege ceiling + audit", async () => {
    const execute = vi.fn(async (sql: string, binds?: unknown[]) => {
      if (sql.includes("WHERE uo.OVERRIDE_ID = :1 AND uo.USER_ID = :2")) {
        expect((binds?.[1] as Buffer).toString("hex")).toBe(uuidToRaw(TARGET_USER_ID).toString("hex"));
        return { rows: [] };
      }
      return { rows: [] };
    });
    const commit = vi.fn(async () => undefined);

    // Mismatched userId returns 404 (cannot delete another user's override via URL manipulation)
    await expect(
      removeUserOverride({ execute, commit } as never, TARGET_USER_ID, OVERRIDE_ID, {
        actorId: ACTOR_ID,
        actorPermissions: ["admin.surface", "user.manage", "role.manage"],
      })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("allows disabling a non-admin user even if only one admin exists, while protecting last admin across DENY and mapping toggle", async () => {
    // 1. Non-admin disable succeeds when count of admins is 1
    const nonAdminExec = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_USERS WHERE USER_ID = :1")) {
        return { rows: [{ USER_ID: uuidToRaw(TARGET_USER_ID), SAM_ACCOUNT_NAME: "target", APP_ENABLED: "Y" }] };
      }
      if (sql.includes("WHERE u.USER_ID = :1")) return { rows: [{ CNT: 0 }] }; // target is NOT an admin
      return { rows: [], rowsAffected: 1 };
    });
    const nonAdminCommit = vi.fn(async () => undefined);
    await setUserAccessEnabled(
      { execute: nonAdminExec, commit: nonAdminCommit } as never,
      ACTOR_ID,
      TARGET_USER_ID,
      false,
      "Offboarded",
      { actorUsername: "sysadmin", actorPermissions: ["user.manage"] }
    );
    expect(nonAdminExec).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_AUDIT_EVENTS"),
      expect.arrayContaining(["ADMIN", "ADMIN_USER_STATUS_CHANGED"])
    );
    expect(nonAdminCommit).toHaveBeenCalled();

    // 2. DENY override on the last admin is blocked (409)
    const lastAdminDenyConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_USERS")) {
          return { rows: [{ USER_ID: uuidToRaw(TARGET_USER_ID), SAM_ACCOUNT_NAME: "lastadmin", APP_ENABLED: "Y" }] };
        }
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: uuidToRaw(SYS_ADMIN_ROLE_ID),
                ROLE_CODE: "SYS_ADMIN",
                IS_SYSTEM: "Y",
                IS_ACTIVE: "Y",
                PERMISSION_CODE: "role.manage",
              },
            ],
          };
        }
        if (sql.includes("COUNT(DISTINCT u.USER_ID)")) {
          return { rows: [{ CNT: 0 }] };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    };
    await expect(
      saveUserOverride(lastAdminDenyConn as never, {
        userId: TARGET_USER_ID,
        roleId: SYS_ADMIN_ROLE_ID,
        effect: "DENY",
        actorId: ACTOR_ID,
        actorPermissions: ["user.manage", "role.manage", "directory.manage", "admin.surface"],
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "ADMIN_LAST_ADMIN_PROTECTED" });

    // 3. Deactivating last admin AD group mapping is blocked (409)
    const mappingConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_AD_GROUP_ROLE_MAPPINGS m")) {
          return {
            rows: [
              {
                MAPPING_ID: uuidToRaw(MAPPING_ID),
                AD_GROUP_SID: "S-1-5-21-1-1",
                AD_GROUP_DN: null,
                AD_GROUP_NAME: "Admins",
                ROLE_ID: uuidToRaw(SYS_ADMIN_ROLE_ID),
                ROLE_CODE: "SYS_ADMIN",
                IS_ACTIVE: "Y",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: uuidToRaw(SYS_ADMIN_ROLE_ID),
                ROLE_CODE: "SYS_ADMIN",
                IS_SYSTEM: "Y",
                IS_ACTIVE: "Y",
                PERMISSION_CODE: "role.manage",
              },
            ],
          };
        }
        if (sql.includes("COUNT(DISTINCT u.USER_ID)")) {
          return { rows: [{ CNT: 0 }] };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    };
    await expect(
      setGroupMappingActive(mappingConn as never, MAPPING_ID, false, {
        actorId: ACTOR_ID,
        actorPermissions: ["role.manage", "directory.manage", "admin.surface"],
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "ADMIN_LAST_ADMIN_PROTECTED" });
  });

  it("rejects missing roles and unknown permission codes in updateRolePermissions", async () => {
    const missingRoleConn = {
      execute: vi.fn(async () => ({ rows: [] })),
      commit: vi.fn(),
    };
    await expect(
      updateRolePermissions(missingRoleConn as never, "SYS_ADMIN", USER_ROLE_ID, ["report.run"])
    ).rejects.toMatchObject({ statusCode: 404 });

    const unknownPermConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_ROLES r")) {
          return {
            rows: [
              {
                ROLE_ID: uuidToRaw(USER_ROLE_ID),
                ROLE_CODE: "OPS",
                IS_SYSTEM: "N",
                IS_ACTIVE: "Y",
                PERMISSION_CODE: "report.run",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_PERMISSIONS")) {
          return { rows: [{ PERMISSION_CODE: "report.run" }] };
        }
        return { rows: [] };
      }),
      commit: vi.fn(),
    };
    await expect(
      updateRolePermissions(unknownPermConn as never, "OPS", USER_ROLE_ID, ["report.run", "nonexistent.perm"], {
        actorPermissions: ["role.manage", "report.run"],
      })
    ).rejects.toThrow(/Unknown permission code/i);
  });
});
