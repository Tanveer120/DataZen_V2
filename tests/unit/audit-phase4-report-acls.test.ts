import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type oracledb from "oracledb";
import express from "express";
import cookieParser from "cookie-parser";
import { uuidToRaw } from "../../src/server/db/raw.js";
import { signAccessToken } from "../../src/server/auth/jwt.js";
import { setCachedSession } from "../../src/server/auth/permissions.js";
import { COOKIE_AT } from "../../src/server/auth/cookies.js";
import * as reportRepo from "../../src/server/repositories/reportRepo.js";
import {
  getUserEffectiveRoleIds,
  authorizeReportEdit,
  assertVersionBelongsToReport,
  publishVersion,
} from "../../src/server/services/reportLifecycleService.js";
import { saveTemplate, toggleFavorite, listUserTemplates } from "../../src/server/services/templateService.js";
import { saveSqlDraft } from "../../src/server/services/sqlReportService.js";
import { ReportLibraryView } from "../../src/web/views/reports/ReportLibraryView.js";

const REPORT_A = "11111111-1111-4111-8111-111111111111";
const REPORT_B = "22222222-2222-4222-8222-222222222222";
const VERSION_B = "33333333-3333-4333-8333-333333333333";
const OWNER_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_USER = "55555555-5555-4555-8555-555555555555";
const ROLE_EDITOR = "66666666-6666-4666-8666-666666666666";
const PERM_ID = "77777777-7777-4777-8777-777777777777";

describe("Phase 4 Audit Remediation — Report ACLs, Ownership & Builder IDORs", () => {
  it("resolves effective roles using AD_GROUPS_JSON and propagates DB errors fail-closed (no silent catch)", async () => {
    const connOk = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_USER_SESSIONS")) {
          expect(sql).toContain("AD_GROUPS_JSON");
          expect(sql).not.toContain("GROUP_SIDS_JSON");
          return { rows: [{ AD_GROUPS_JSON: JSON.stringify(["S-1-5-21-100"]) }] };
        }
        if (sql.includes("FROM DZ_AD_GROUP_ROLE_MAPPINGS")) {
          return { rows: [{ ROLE_ID: uuidToRaw(ROLE_EDITOR) }] };
        }
        if (sql.includes("FROM DZ_USER_ROLE_OVERRIDES")) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    const roles = await getUserEffectiveRoleIds(connOk, OTHER_USER);
    expect(roles).toEqual([ROLE_EDITOR]);

    const connFail = {
      execute: vi.fn(async () => {
        throw new Error("ORA-00904: invalid identifier");
      }),
    } as unknown as oracledb.Connection;

    await expect(getUserEffectiveRoleIds(connFail, OTHER_USER)).rejects.toThrow("ORA-00904");
  });

  it("blocks deleting the last permission grant on a restricted report (409), allowing it when another grant exists or unrestricted", async () => {
    const connLastRestricted = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(REPORT_A),
                OWNER_USER_ID: uuidToRaw(OWNER_ID),
                IS_RESTRICTED: "Y",
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        if (sql.includes("COUNT(*)")) {
          return { rows: [{ CNT: 0 }] };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    await expect(reportRepo.deleteReportPermission(connLastRestricted, REPORT_A, PERM_ID)).rejects.toMatchObject({
      statusCode: 409,
      code: "LAST_PERMISSION_PROTECTED",
    });

    const connTwoGrants = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(REPORT_A),
                OWNER_USER_ID: uuidToRaw(OWNER_ID),
                IS_RESTRICTED: "Y",
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        if (sql.includes("COUNT(*)")) {
          return { rows: [{ CNT: 1 }] };
        }
        return { rowsAffected: 1 };
      }),
    } as unknown as oracledb.Connection;

    await expect(reportRepo.deleteReportPermission(connTwoGrants, REPORT_A, PERM_ID)).resolves.toBeUndefined();
  });

  it("pushes visibility, category, and favorite predicates into SQL before FETCH NEXT in listReportsWithDetails", async () => {
    let capturedSql = "";
    let capturedBinds: unknown[] = [];
    const conn = {
      execute: vi.fn(async (sql: string, binds: unknown[]) => {
        capturedSql = sql;
        capturedBinds = binds;
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    await reportRepo.listReportsWithDetails(conn, {
      publishedOnly: false,
      category: "Finance",
      favoriteUserId: OTHER_USER,
      viewer: {
        userId: OTHER_USER,
        roleIds: [ROLE_EDITOR],
        isAdmin: false,
        canEditAny: false,
        draftScopeOnly: true,
      },
    });

    expect(capturedSql).toContain("DZ_REPORT_FAVORITES");
    expect(capturedSql).toContain("COALESCE(rc.CATEGORY_NAME, 'General')");
    expect(capturedSql).toContain("r.IS_RESTRICTED = 'N'");
    expect(capturedSql.indexOf("DZ_REPORT_FAVORITES")).toBeLessThan(capturedSql.indexOf("FETCH NEXT 100 ROWS ONLY"));
    expect(capturedBinds).toContain("Finance");
  });

  it("enforces ownership, CAN_EDIT, and versionId<->reportId binding on builders and publishVersion", async () => {
    const conn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(REPORT_A),
                OWNER_USER_ID: uuidToRaw(OWNER_ID),
                IS_RESTRICTED: "Y",
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_PERMISSIONS")) {
          return {
            rows: [
              {
                PERMISSION_ID: uuidToRaw(PERM_ID),
                REPORT_ID: uuidToRaw(REPORT_A),
                GRANTEE_TYPE: "ROLE",
                GRANTEE_ID: uuidToRaw(ROLE_EDITOR),
                CAN_RUN: "Y",
                CAN_EXPORT: "N",
                CAN_EDIT: "Y",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_VERSIONS")) {
          return {
            rows: [
              {
                VERSION_ID: uuidToRaw(VERSION_B),
                REPORT_ID: uuidToRaw(REPORT_B),
                VERSION_NUMBER: 1,
                STATUS: "DRAFT",
                REPORT_MODE: "SQL",
                SQL_MODE: "WRAP",
                ROW_LIMIT: 1000,
                TIMEOUT_SECONDS: 30,
                CREATED_AT: new Date(),
                PUBLISHED_AT: null,
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    // Non-owner without CAN_EDIT and without report.edit.any is rejected (403)
    await expect(
      authorizeReportEdit(conn, {
        reportId: REPORT_A,
        userId: OTHER_USER,
        roleIds: [],
        isAdmin: false,
        canEditAny: false,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: "REPORT_EDIT_DENIED" });

    // Owner is allowed
    await expect(
      authorizeReportEdit(conn, {
        reportId: REPORT_A,
        userId: OWNER_ID,
        roleIds: [],
        isAdmin: false,
        canEditAny: false,
      })
    ).resolves.toMatchObject({ allowed: true, isOwner: true });

    // Role grant with CAN_EDIT='Y' is allowed
    await expect(
      authorizeReportEdit(conn, {
        reportId: REPORT_A,
        userId: OTHER_USER,
        roleIds: [ROLE_EDITOR],
        isAdmin: false,
        canEditAny: false,
      })
    ).resolves.toMatchObject({ allowed: true, isOwner: false });

    // Cross-report versionId IDOR fails with 403 VERSION_REPORT_MISMATCH
    await expect(assertVersionBelongsToReport(conn, REPORT_A, VERSION_B)).rejects.toMatchObject({
      statusCode: 403,
      code: "VERSION_REPORT_MISMATCH",
    });

    await expect(
      publishVersion(conn, REPORT_A, VERSION_B, "owner_user", {
        userId: OWNER_ID,
        roleIds: [],
        isAdmin: false,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: "VERSION_REPORT_MISMATCH" });

    await expect(
      saveSqlDraft(conn, {
        reportId: REPORT_A,
        versionId: VERSION_B,
        sqlText: "SELECT 1 AS X FROM DUAL",
        sqlMode: "WRAP",
        actorUsername: "owner_user",
        actor: { userId: OWNER_ID, roleIds: [], isAdmin: false },
      })
    ).rejects.toMatchObject({ statusCode: 403, code: "VERSION_REPORT_MISMATCH" });
  });

  it("enforces report access on saveTemplate, toggleFavorite, and filters listUserTemplates", async () => {
    const restrictedConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(REPORT_A),
                OWNER_USER_ID: uuidToRaw(OWNER_ID),
                IS_RESTRICTED: "Y",
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    await expect(
      saveTemplate(restrictedConn, {
        reportId: REPORT_A,
        userId: OTHER_USER,
        templateName: "Unauthorized Copy",
        selectedColumns: ["A"],
        filterTree: null,
        sorts: [],
        parameters: {},
        actor: { roleIds: [], isAdmin: false },
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      toggleFavorite(restrictedConn, REPORT_A, OTHER_USER, { roleIds: [], isAdmin: false })
    ).rejects.toMatchObject({ statusCode: 403 });

    const listConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORT_TEMPLATES")) {
          return {
            rows: [
              {
                TEMPLATE_ID: Buffer.alloc(16, 1),
                REPORT_ID: uuidToRaw(REPORT_A),
                REPORT_NAME: "Restricted Report",
                REPORT_CODE: "RST_01",
                IS_RESTRICTED: "Y",
                OWNER_USER_ID: uuidToRaw(OWNER_ID),
                VERSION_ID: uuidToRaw(VERSION_B),
                TEMPLATE_NAME: "My Old Template",
                DESCRIPTION: null,
                COMPATIBILITY_STATUS: "VALID",
                DIAGNOSTICS_JSON: "[]",
                UPDATED_AT: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    const visibleTemplates = await listUserTemplates(listConn, OTHER_USER, { roleIds: [], isAdmin: false });
    expect(visibleTemplates).toEqual([]);
  });

  it("only renders Edit/Manage links in ReportLibraryView for rows with canEdit=true and keeps V0018 fail-closed default", () => {
    const html = String(
      ReportLibraryView({
        canCreate: true,
        canManageAdmin: true,
        reports: [
          {
            reportId: REPORT_A,
            reportCode: "MINE_01",
            reportName: "My Editable Report",
            description: null,
            categoryName: "General",
            ownerUserId: OWNER_ID,
            isRestricted: true,
            canEdit: true,
            currentVersionId: VERSION_B,
            currentVersionNumber: 1,
            currentVersionStatus: "PUBLISHED",
            currentReportMode: "SQL",
            isArchived: false,
          },
          {
            reportId: REPORT_B,
            reportCode: "OTHER_01",
            reportName: "Other Teams Report",
            description: null,
            categoryName: "General",
            ownerUserId: OTHER_USER,
            isRestricted: false,
            canEdit: false,
            currentVersionId: VERSION_B,
            currentVersionNumber: 1,
            currentVersionStatus: "PUBLISHED",
            currentReportMode: "VISUAL",
            isArchived: false,
          },
        ],
      })
    );

    expect(html).toContain(`/reports/${REPORT_A}/build-sql`);
    expect(html).toContain(`/admin/reports/${REPORT_A}`);
    expect(html).not.toContain(`/reports/${REPORT_B}/build-visual`);
    expect(html).not.toContain(`/admin/reports/${REPORT_B}`);

    const mig = fs.readFileSync(
      path.join(process.cwd(), "database", "migrations", "V0018__phase4_report_acls.sql"),
      "utf8"
    );
    expect(mig).toContain("IS_RESTRICTED CHAR(1) DEFAULT 'Y' NOT NULL");
    expect(mig).toContain("UPDATE DZ_REPORTS R");
  });

  it("requires explicit admin edit scope across builder & admin routes (router smoke test)", async () => {
    const sid = "88888888-8888-4888-8888-888888888888";
    setCachedSession(
      sid,
      {
        revoked: false,
        appEnabled: true,
        directoryDisabled: false,
        expiresAtMs: Date.now() + 60_000,
        permissionEpoch: 1,
        permissions: ["report.run"],
      },
      60
    );
    const tok = signAccessToken({
      sub: OTHER_USER,
      sid,
      sam: "viewer",
      name: "Viewer User",
      ep: 1,
      csrf: "csrf1",
      perm: ["report.run"],
    });

    const { createAdminReportsRouter } = await import("../../src/web/routes/adminReports.js");
    const { createSqlBuilderRouter } = await import("../../src/web/routes/sqlBuilder.js");
    const app = express();
    app.use(cookieParser());
    app.use(createAdminReportsRouter());
    app.use(createSqlBuilderRouter());
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const port = (srv.address() as AddressInfo).port;
      const r1 = await fetch(`http://127.0.0.1:${port}/admin/reports/${REPORT_A}`, {
        headers: { Cookie: `${COOKIE_AT}=${tok}` },
      });
      expect(r1.status).toBe(403);
      const r2 = await fetch(`http://127.0.0.1:${port}/reports/${REPORT_A}/build-sql`, {
        headers: { Cookie: `${COOKIE_AT}=${tok}` },
      });
      expect(r2.status).toBe(403);
    } finally {
      await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
