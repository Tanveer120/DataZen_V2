import { describe, it, expect, vi, beforeAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import ExcelJS from "exceljs";
import express from "express";
import cookieParser from "cookie-parser";
import type oracledb from "oracledb";
import { uuidToRaw } from "../../src/server/db/raw.js";
import { signAccessToken } from "../../src/server/auth/jwt.js";
import { setCachedSession } from "../../src/server/auth/permissions.js";
import { COOKIE_AT } from "../../src/server/auth/cookies.js";
import {
  validateAndBuildRuntimeParameters,
  getUserReportDefinition,
  executeUserReport,
  type RuntimeParamDef,
} from "../../src/server/services/runnerService.js";
import { writeWithBackpressure } from "../../src/server/services/exportService.js";
import { storePendingInput, deletePendingInput } from "../../src/server/services/inputService.js";
import { createExecutionApiRouter } from "../../src/api/executionRoutes.js";
import { writeExecutionInputFile, writeExecutionOutputFile } from "../../src/server/services/executionAuditFiles.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

describe("Phase 6 Audit Remediation — Runner, Exports, Input Bounds & Inference Control", () => {
  it("validates runtime parameters strictly against declared parameters and rejects objects/unknown keys", () => {
    const defs: RuntimeParamDef[] = [
      { paramName: "P_DEPT", dataxDataType: "TEXT", isRequired: true, isMultiValue: false, defaultValue: "OPS" },
      { paramName: "P_MIN", dataxDataType: "NUMBER", isRequired: false, isMultiValue: false, defaultValue: null },
      { paramName: "P_IDS", dataxDataType: "NUMBER", isRequired: false, isMultiValue: true, defaultValue: null },
    ];

    // Defaults applied when empty
    expect(validateAndBuildRuntimeParameters({}, defs)).toEqual({
      P_DEPT: "OPS",
      P_MIN: null,
      P_IDS: null,
    });

    // Rejects unknown parameter
    expect(() => validateAndBuildRuntimeParameters({ P_EXTRA: "x" }, defs)).toThrow(/Unknown or undeclared/i);

    // Rejects Oracle bind-definition objects
    expect(() =>
      validateAndBuildRuntimeParameters({ P_DEPT: { dir: 3003, type: 2004 } }, defs)
    ).toThrow(/scalar value/i);

    // Rejects non-numeric NUMBER parameter
    expect(() => validateAndBuildRuntimeParameters({ P_MIN: "abc" }, defs)).toThrow(/valid number/i);

    // Coerces multi-value numbers cleanly
    expect(validateAndBuildRuntimeParameters({ P_IDS: "10, 20" }, defs)).toEqual({
      P_DEPT: "OPS",
      P_MIN: null,
      P_IDS: [10, 20],
    });
  });

  it("omits sensitive and restricted-column filter fields for non-data-admins (inference control)", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const ownerId = "22222222-2222-4222-8222-222222222222";
    const userId = "33333333-3333-4333-8333-333333333333";
    const verRaw = Buffer.alloc(16, 7);

    const conn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_REPORTS r")) {
          return {
            rows: [
              {
                REPORT_CODE: "EMP_RPT",
                REPORT_NAME: "Employee Report",
                DESCRIPTION: null,
                ALLOWED_EXPORTS: "xlsx",
                ALLOWED_VISUALIZATIONS: "",
                VERSION_ID: verRaw,
                VERSION_NUMBER: 1,
                STATUS: "PUBLISHED",
                SQL_MODE: "WRAP",
                SQL_TEXT: "SELECT EMP_NAME, SSN, SALARY FROM RPTAPP.V_EMP",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_COLUMNS")) {
          return {
            rows: [
              {
                COLUMN_KEY: "EMP_NAME",
                RESULT_ALIAS: "EMP_NAME",
                DISPLAY_LABEL: "Name",
                DATAX_DATA_TYPE: "TEXT",
                IS_SELECTABLE: "Y",
                IS_DEFAULT_OUTPUT: "Y",
                IS_SORTABLE: "Y",
                IS_SENSITIVE: "N",
              },
              {
                COLUMN_KEY: "SSN",
                RESULT_ALIAS: "SSN",
                DISPLAY_LABEL: "SSN",
                DATAX_DATA_TYPE: "TEXT",
                IS_SELECTABLE: "Y",
                IS_DEFAULT_OUTPUT: "N",
                IS_SORTABLE: "N",
                IS_SENSITIVE: "Y",
              },
              {
                COLUMN_KEY: "SALARY",
                RESULT_ALIAS: "SALARY",
                DISPLAY_LABEL: "Salary",
                DATAX_DATA_TYPE: "NUMBER",
                IS_SELECTABLE: "Y",
                IS_DEFAULT_OUTPUT: "N",
                IS_SORTABLE: "N",
                IS_SENSITIVE: "N",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORTS")) {
          return {
            rows: [
              {
                REPORT_ID: uuidToRaw(reportId),
                OWNER_USER_ID: uuidToRaw(ownerId),
                IS_RESTRICTED: "N",
                IS_ARCHIVED: "N",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_COLUMN_RESTRICTIONS")) {
          return {
            rows: [
              {
                RESTRICTION_ID: Buffer.alloc(16, 4),
                COLUMN_KEY: "SALARY",
                GRANTEE_TYPE: "USER",
                GRANTEE_ID: uuidToRaw(userId),
                IS_HIDDEN: "Y",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_FILTER_FIELDS")) {
          return {
            rows: [
              {
                FILTER_FIELD_ID: Buffer.alloc(16, 10),
                FIELD_KEY: "EMP_NAME",
                SOURCE_COLUMN_KEY: "EMP_NAME",
                IS_SENSITIVE: "N",
                DISPLAY_LABEL: "Name",
                EXPRESSION: '"EMP_NAME"',
                DATAX_DATA_TYPE: "TEXT",
                IS_CASE_INSENSITIVE: "N",
                IS_LARGE_INPUT_ENABLED: "N",
              },
              {
                FILTER_FIELD_ID: Buffer.alloc(16, 11),
                FIELD_KEY: "SSN_FLT",
                SOURCE_COLUMN_KEY: "SSN",
                IS_SENSITIVE: "Y",
                DISPLAY_LABEL: "SSN",
                EXPRESSION: '"SSN"',
                DATAX_DATA_TYPE: "TEXT",
                IS_CASE_INSENSITIVE: "N",
                IS_LARGE_INPUT_ENABLED: "N",
              },
              {
                FILTER_FIELD_ID: Buffer.alloc(16, 12),
                FIELD_KEY: "SALARY_FLT",
                SOURCE_COLUMN_KEY: "SALARY",
                IS_SENSITIVE: "N",
                DISPLAY_LABEL: "Salary",
                EXPRESSION: '"SALARY"',
                DATAX_DATA_TYPE: "NUMBER",
                IS_CASE_INSENSITIVE: "N",
                IS_LARGE_INPUT_ENABLED: "N",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_REPORT_FILTER_OPERATORS")) {
          return { rows: [{ OPERATOR_CODE: "EQ" }] };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    const userDef = await getUserReportDefinition(conn, reportId, userId, [], false);
    expect(userDef.columns.map((c) => c.columnKey)).toEqual(["EMP_NAME"]);
    expect(userDef.filterFields.map((f) => f.fieldKey)).toEqual(["EMP_NAME"]);
  });

  it("enforces per-user concurrency and sets callTimeout during executeUserReport", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const userId = "44444444-4444-4444-8444-444444444444";
    const verRaw = Buffer.alloc(16, 7);

    let releaseFirst!: () => void;
    const firstHold = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const makeConn = (blockQuery: boolean) =>
      ({
        callTimeout: 0,
        break: vi.fn(async () => undefined),
        commit: vi.fn(async () => undefined),
        execute: vi.fn(async (sql: string) => {
          if (sql.includes("FROM DZ_REPORTS r")) {
            return {
              rows: [
                {
                  REPORT_CODE: "R1",
                  REPORT_NAME: "R1",
                  DESCRIPTION: null,
                  ALLOWED_EXPORTS: "xlsx",
                  ALLOWED_VISUALIZATIONS: "",
                  VERSION_ID: verRaw,
                  VERSION_NUMBER: 1,
                  STATUS: "PUBLISHED",
                  SQL_MODE: "WRAP",
                  SQL_TEXT: "SELECT COL1 FROM RPTAPP.V1",
                },
              ],
            };
          }
          if (sql.includes("FROM DZ_REPORT_COLUMNS")) {
            return {
              rows: [
                {
                  COLUMN_KEY: "COL1",
                  RESULT_ALIAS: "COL1",
                  DISPLAY_LABEL: "Col 1",
                  DATAX_DATA_TYPE: "TEXT",
                  IS_SELECTABLE: "Y",
                  IS_DEFAULT_OUTPUT: "Y",
                  IS_SORTABLE: "Y",
                  IS_SENSITIVE: "N",
                },
              ],
            };
          }
          if (sql.includes("FROM DZ_REPORTS")) {
            return {
              rows: [
                {
                  REPORT_ID: uuidToRaw(reportId),
                  OWNER_USER_ID: uuidToRaw(userId),
                  IS_RESTRICTED: "N",
                  IS_ARCHIVED: "N",
                },
              ],
            };
          }
          if (sql.includes('FROM (SELECT COL1 FROM RPTAPP.V1')) {
            if (blockQuery) await firstHold;
            return { rows: [{ COL1: "ok" }] };
          }
          return { rows: [] };
        }),
      }) as unknown as oracledb.Connection;

    const c1 = makeConn(true);
    const c2 = makeConn(true);
    const c3 = makeConn(false);

    const p1 = executeUserReport(c1, { reportId, userId, roleIds: [], isAdmin: false, page: 1, pageSize: 10 });
    const p2 = executeUserReport(c2, { reportId, userId, roleIds: [], isAdmin: false, page: 1, pageSize: 10 });

    // Wait briefly so p1 & p2 reach conn.execute after acquireUserSlot
    await new Promise((r) => setTimeout(r, 30));
    await expect(
      executeUserReport(c3, { reportId, userId, roleIds: [], isAdmin: false, page: 1, pageSize: 10 })
    ).rejects.toMatchObject({ statusCode: 429, code: "EXEC_CONCURRENCY_LIMIT" });

    releaseFirst();
    const res1 = await p1;
    await p2;
    expect(res1.rows).toEqual([{ COL1: "ok" }]);
    expect(c1.callTimeout).toBeGreaterThan(0);
  });

  it("awaits drain on stream backpressure in writeWithBackpressure", async () => {
    const written: string[] = [];
    let drained = false;
    const slowStream = new Writable({
      highWaterMark: 4,
      write(chunk, _enc, cb) {
        written.push(chunk.toString());
        setTimeout(() => {
          drained = true;
          cb();
        }, 15);
      },
    });
    await writeWithBackpressure(slowStream, "1234567890");
    expect(drained).toBe(true);
    expect(written.join("")).toBe("1234567890");
  });

  it("validates POST /api/v1/inputs with Zod and enforces per-user input set cap", async () => {
    const userId = "55555555-5555-4555-8555-555555555555";
    const refs: string[] = [];
    for (let i = 0; i < 5; i++) {
      refs.push(storePendingInput(userId, `A${i}`, "TEXT").setRef);
    }
    expect(() => storePendingInput(userId, "A5", "TEXT")).toThrow(/active input sets/i);
    for (const r of refs) deletePendingInput(r, userId);

    const sid = "66666666-6666-4666-8666-666666666666";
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
      sub: userId,
      sid,
      sam: "u5",
      name: "User 5",
      ep: 1,
      csrf: "c1",
      perm: ["report.run"],
    });

    const app = express();
    app.use(cookieParser());
    app.use(createExecutionApiRouter());
    app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const port = (srv.address() as AddressInfo).port;
      const bad = await fetch(`http://127.0.0.1:${port}/api/v1/inputs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `${COOKIE_AT}=${tok}` },
        body: JSON.stringify({ rawText: "1,2", dataType: "CLOB" }),
      });
      expect(bad.status).toBe(400);
    } finally {
      await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("sanitizes formula prefixes across audit Input and Output XLSX headers and parameter keys", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dz-phase6-"));
    const prevLogDir = process.env.LOG_DIR;
    process.env.LOG_DIR = tmpDir;
    try {
      const inPath = await writeExecutionInputFile({
        filename: "formula_test_Input.xlsx",
        reportCode: "=CMD()",
        reportName: "+SUM(1,2)",
        username: "@admin",
        executedAt: "30-12-2026 12:00:00",
        selectedColumns: ["=COL1"],
        parameters: { "=PARAM_KEY()": "=PARAM_VAL()" },
      });
      const outPath = await writeExecutionOutputFile({
        filename: "formula_test_Output.xlsx",
        columns: [{ columnKey: "C1", displayLabel: "=HEADER_EVIL()", dataxDataType: "TEXT" }],
        rows: [{ C1: "-1+1" }],
      });

      const wbIn = new ExcelJS.Workbook();
      await wbIn.xlsx.readFile(inPath);
      expect(wbIn.getWorksheet("Summary")!.getCell("B2").value).toBe("'=CMD()");
      expect(wbIn.getWorksheet("Summary")!.getCell("B3").value).toBe("'+SUM(1,2)");
      expect(wbIn.getWorksheet("Summary")!.getCell("B4").value).toBe("'@admin");
      expect(wbIn.getWorksheet("Parameters")!.getCell("A2").value).toBe("'=PARAM_KEY()");
      expect(wbIn.getWorksheet("Parameters")!.getCell("B2").value).toBe("'=PARAM_VAL()");

      const wbOut = new ExcelJS.Workbook();
      await wbOut.xlsx.readFile(outPath);
      expect(wbOut.getWorksheet("Output")!.getCell("A1").value).toBe("'=HEADER_EVIL()");
      expect(wbOut.getWorksheet("Output")!.getCell("A2").value).toBe("'-1+1");
    } finally {
      process.env.LOG_DIR = prevLogDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
