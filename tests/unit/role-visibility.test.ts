import { describe, expect, it, vi } from "vitest";
import { createCustomRole } from "../../src/server/services/adminIdentityService.js";
import { filterVisibleReportsForUser } from "../../src/server/repositories/reportRepo.js";
import { AdminRolesView } from "../../src/web/views/admin/AdminIdentityViews.js";
import { AdminUsersView } from "../../src/web/views/admin/AdminUsersView.js";
import { AdminReportDetailView } from "../../src/web/views/admin/AdminReportsViews.js";

describe("Role Creation, AD User Mapping & Role-Scoped Report Visibility", () => {
  it("creates custom roles like OPS and SALES and validates role codes", async () => {
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_PERMISSIONS")) return { rows: [{ PERMISSION_CODE: "report.run" }] };
      if (sql.includes("SELECT COUNT(*)")) return { rows: [{ CNT: 0 }] };
      return { rowsAffected: 1 };
    });
    const commit = vi.fn(async () => {});

    await expect(
      createCustomRole({ execute, commit } as never, {
        roleCode: "bad code!",
        roleName: "Bad",
        permissionCodes: [],
      })
    ).rejects.toThrow(/Role code/i);

    const roleId = await createCustomRole({ execute, commit } as never, {
      roleCode: "OPS",
      roleName: "Operations Team",
      description: "OPS Reports",
      permissionCodes: ["report.run"],
      actorPermissions: ["role.manage", "report.run"],
    });
    expect(roleId).toMatch(/^[0-9a-f-]{36}$/);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO DZ_ROLES"),
      expect.arrayContaining(["OPS", "Operations Team"])
    );
  });

  it("filters reports by role so OPS only sees OPS reports and SALES only sees SALES reports", async () => {
    const opsRoleId = "11111111-1111-1111-1111-111111111111";
    const salesRoleId = "22222222-2222-2222-2222-222222222222";
    const opsRptId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const salesRptId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const openRptId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

    const conn = {
      execute: vi.fn(async () => ({
        rows: [
          {
            REPORT_ID: Buffer.from(opsRptId.replace(/-/g, ""), "hex"),
            GRANTEE_TYPE: "ROLE",
            GRANTEE_ID: Buffer.from(opsRoleId.replace(/-/g, ""), "hex"),
            CAN_RUN: "Y",
          },
          {
            REPORT_ID: Buffer.from(salesRptId.replace(/-/g, ""), "hex"),
            GRANTEE_TYPE: "ROLE",
            GRANTEE_ID: Buffer.from(salesRoleId.replace(/-/g, ""), "hex"),
            CAN_RUN: "Y",
          },
        ],
      })),
    };

    const allReports = [
      { reportId: opsRptId, name: "OPS Report" },
      { reportId: salesRptId, name: "Sales Report" },
      { reportId: openRptId, name: "General Report", isRestricted: false },
      { reportId: "44444444-4444-4444-8444-444444444444", name: "Restricted Report", isRestricted: true },
    ];

    const opsVisible = await filterVisibleReportsForUser(conn as never, allReports, {
      userId: "u-ops",
      roleIds: [opsRoleId],
      isAdmin: false,
    });
    expect(opsVisible.map((r) => r.name)).toEqual(["OPS Report", "General Report"]);

    const salesVisible = await filterVisibleReportsForUser(conn as never, allReports, {
      userId: "u-sales",
      roleIds: [salesRoleId],
      isAdmin: false,
    });
    expect(salesVisible.map((r) => r.name)).toEqual(["Sales Report", "General Report"]);
  });

  it("renders Role Creation, AD User Role Assignment, and Per-Report Role Visibility UI", () => {
    const rolesHtml = String(
      AdminRolesView({
        roles: [],
        permissions: [
          { permissionId: "p1", permissionCode: "report.run", description: "Run", category: "REPORT" },
        ],
      })
    );
    expect(rolesHtml).toContain("Create Custom Role");
    expect(rolesHtml).toContain("+ Create Role");

    const usersHtml = String(
      AdminUsersView({
        users: [
          {
            userId: "u1",
            samAccountName: "jdoe",
            displayName: "Jane Doe",
            email: null,
            department: "OPS",
            title: null,
            appEnabled: true,
            appDisabledReason: null,
            lastLoginAt: null,
          },
        ],
        roles: [
          { roleId: "r1", roleCode: "OPS", roleName: "Operations", isSystem: false, permissionCodes: ["report.run"] },
        ],
      })
    );
    expect(usersHtml).toContain("Assign Role to AD User");
    expect(usersHtml).toContain("OPS — Operations");

    const detailHtml = String(
      AdminReportDetailView({
        reportId: "rpt-1",
        versions: [],
        permissions: [
          {
            permissionId: "perm-1",
            reportId: "rpt-1",
            granteeType: "ROLE",
            granteeId: "r1",
            canRun: true,
            canExport: true,
            canEdit: false,
          },
        ],
        roles: [
          { roleId: "r1", roleCode: "OPS", roleName: "Operations", isSystem: false, permissionCodes: ["report.run"] },
        ],
        users: [],
      })
    );
    expect(detailHtml).toContain("Grant Role Access");
    expect(detailHtml).toContain("OPS (Operations)");
  });
});
