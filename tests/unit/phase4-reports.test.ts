import { describe, it, expect, vi, beforeAll } from "vitest";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 4 — Data Sources, Versioning, Per-Report RBAC & Library", () => {
  it("maps Oracle column types to DataxDataType correctly", async () => {
    const { mapOracleType } = await import("../../src/server/repositories/dataSourceRepo.js");
    expect(mapOracleType("VARCHAR2")).toBe("TEXT");
    expect(mapOracleType("NUMBER")).toBe("NUMBER");
    expect(mapOracleType("TIMESTAMP(6)")).toBe("DATE");
    expect(mapOracleType("CLOB")).toBe("CLOB");
  });

  it("enforces per-report grants when DZ_REPORT_PERMISSIONS has rows and filters hidden columns", async () => {
    const { authorizeReportAccess } = await import("../../src/server/services/reportLifecycleService.js");
    const permRow = {
      PERMISSION_ID: Buffer.alloc(16, 1),
      REPORT_ID: Buffer.alloc(16, 2),
      GRANTEE_TYPE: "ROLE",
      GRANTEE_ID: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
      CAN_RUN: "Y",
      CAN_EXPORT: "N",
      CAN_EDIT: "N",
    };
    const restrictionRow = {
      RESTRICTION_ID: Buffer.alloc(16, 3),
      COLUMN_KEY: "SSN",
      GRANTEE_TYPE: "USER",
      GRANTEE_ID: Buffer.from("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "hex"),
      IS_HIDDEN: "Y",
    };

    const fakeConn = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ rows: [permRow] })
        .mockResolvedValueOnce({ rows: [restrictionRow] }),
    };

    const cols = [{ columnKey: "POLICY_NO" }, { columnKey: "SSN" }];
    const allowed = await authorizeReportAccess(
      fakeConn as never,
      {
        reportId: "02020202-0202-0202-0202-020202020202",
        userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        roleIds: ["01234567-89ab-cdef-0123-456789abcdef"],
        isAdmin: false,
        requiredGrant: "canRun",
      },
      cols
    );
    expect(allowed).toEqual([{ columnKey: "POLICY_NO" }]);

    // Export should be denied when CAN_EXPORT = 'N'
    const fakeConnExport = { execute: vi.fn().mockResolvedValueOnce({ rows: [permRow] }) };
    await expect(
      authorizeReportAccess(
        fakeConnExport as never,
        {
          reportId: "02020202-0202-0202-0202-020202020202",
          userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          roleIds: ["01234567-89ab-cdef-0123-456789abcdef"],
          isAdmin: false,
          requiredGrant: "canExport",
        },
        cols
      )
    ).rejects.toThrow(/permission to export/i);
  }, 15_000);

  it("allows running when DZ_REPORT_PERMISSIONS has zero rows (fallback to route RBAC)", async () => {
    const { authorizeReportAccess } = await import("../../src/server/services/reportLifecycleService.js");
    const fakeConn = {
      execute: vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }),
    };
    const allowed = await authorizeReportAccess(
      fakeConn as never,
      {
        reportId: "02020202-0202-0202-0202-020202020202",
        userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        roleIds: [],
        isAdmin: false,
        requiredGrant: "canRun",
      },
      [{ columnKey: "POLICY_NO" }]
    );
    expect(allowed).toEqual([{ columnKey: "POLICY_NO" }]);
  });

  it("hides New Report and Manage buttons from standard users in ReportLibraryView", async () => {
    const { ReportLibraryView } = await import("../../src/web/views/reports/ReportLibraryView.js");
    const html = String(
      ReportLibraryView({
        canCreate: false,
        reports: [
          {
            reportId: "r1",
            reportCode: "POL_01",
            reportName: "Policy Report",
            description: null,
            categoryName: "General",
            currentVersionId: "v1",
            currentVersionNumber: 1,
            currentVersionStatus: "PUBLISHED",
            currentReportMode: "SQL",
            isArchived: false,
          },
        ],
      })
    );
    expect(html).not.toContain("+ New Report");
    expect(html).not.toContain(">Manage<");
    expect(html).toContain(">Run<");
  });
});
