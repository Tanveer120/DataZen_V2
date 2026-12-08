import { describe, expect, it, vi } from "vitest";
import { clonePublishedToDraft, resolveEditableVersionId } from "../../src/server/services/reportLifecycleService.js";
import { uuidToRaw } from "../../src/server/db/raw.js";
import type oracledb from "oracledb";

describe("Report Versioning — clonePublishedToDraft", () => {
  it("clones published v1 into draft v2 including columns, filter fields, operators, and parameters", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const v1Id = "22222222-2222-4222-8222-222222222222";
    const ffId = uuidToRaw("33333333-3333-4333-8333-333333333333");

    const executedSql: string[] = [];
    const mockConn = {
      execute: vi.fn(async (sql: string) => {
        executedSql.push(sql);
        if (sql.includes("FROM DZ_REPORT_VERSIONS WHERE REPORT_ID")) {
          return {
            rows: [
              {
                VERSION_ID: uuidToRaw(v1Id),
                REPORT_ID: uuidToRaw(reportId),
                VERSION_NUMBER: 1,
                STATUS: "PUBLISHED",
                REPORT_MODE: "SQL",
                SQL_MODE: "WRAP",
                ROW_LIMIT: 10000,
                TIMEOUT_SECONDS: 120,
                CREATED_AT: new Date(),
                PUBLISHED_AT: new Date(),
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID")) {
          return { rows: [{ FILTER_FIELD_ID: ffId }] };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    const result = await clonePublishedToDraft(mockConn, reportId, "admin_user");

    expect(result.versionNumber).toBe(2);
    expect(result.reportMode).toBe("SQL");
    expect(result.versionId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(executedSql.some((s) => s.includes("INSERT INTO DZ_REPORT_VERSIONS"))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO DZ_REPORT_COLUMNS"))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO DZ_REPORT_FILTER_FIELDS"))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO DZ_REPORT_FILTER_OPERATORS"))).toBe(true);
    expect(executedSql.some((s) => s.includes("INSERT INTO DZ_REPORT_PARAMETERS"))).toBe(true);
    expect((mockConn as unknown as { commit: ReturnType<typeof vi.fn> }).commit).toHaveBeenCalledTimes(1);
  });

  it("throws 409 DRAFT_ALREADY_EXISTS if a draft or testing version already exists", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const v2Id = "22222222-2222-4222-8222-222222222222";

    const mockConn = {
      execute: vi.fn(async () => ({
        rows: [
          {
            VERSION_ID: uuidToRaw(v2Id),
            REPORT_ID: uuidToRaw(reportId),
            VERSION_NUMBER: 2,
            STATUS: "DRAFT",
            REPORT_MODE: "VISUAL",
            SQL_MODE: null,
            ROW_LIMIT: 10000,
            TIMEOUT_SECONDS: 120,
            CREATED_AT: new Date(),
            PUBLISHED_AT: null,
          },
        ],
      })),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    await expect(clonePublishedToDraft(mockConn, reportId, "admin_user")).rejects.toMatchObject({
      code: "DRAFT_ALREADY_EXISTS",
      statusCode: 409,
    });
  });

  it("resolveEditableVersionId returns existing DRAFT id or clones PUBLISHED to a new DRAFT", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const v1Id = "22222222-2222-4222-8222-222222222222";

    const draftConn = {
      execute: vi.fn(async () => ({
        rows: [{ REPORT_ID: uuidToRaw(reportId), STATUS: "DRAFT" }],
      })),
    } as unknown as oracledb.Connection;
    expect(await resolveEditableVersionId(draftConn, v1Id, "admin_user")).toBe(v1Id);

    const publishedConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("SELECT REPORT_ID, STATUS FROM DZ_REPORT_VERSIONS WHERE VERSION_ID")) {
          return { rows: [{ REPORT_ID: uuidToRaw(reportId), STATUS: "PUBLISHED" }] };
        }
        if (sql.includes("FROM DZ_REPORT_VERSIONS WHERE REPORT_ID")) {
          return {
            rows: [
              {
                VERSION_ID: uuidToRaw(v1Id),
                REPORT_ID: uuidToRaw(reportId),
                VERSION_NUMBER: 1,
                STATUS: "PUBLISHED",
                REPORT_MODE: "VISUAL",
                SQL_MODE: "WRAP",
                ROW_LIMIT: 10000,
                TIMEOUT_SECONDS: 120,
                CREATED_AT: new Date(),
                PUBLISHED_AT: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      }),
      commit: vi.fn(async () => undefined),
    } as unknown as oracledb.Connection;

    const newDraftId = await resolveEditableVersionId(publishedConn, v1Id, "admin_user");
    expect(newDraftId).not.toBe(v1Id);
    expect(newDraftId).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
