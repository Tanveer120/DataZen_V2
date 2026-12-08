import { describe, expect, it, vi } from "vitest";
import { compileQuery, type AuthorizationContext } from "../../src/server/domain/compiler/compiler.js";
import { prepareLargeMultiValueGtts } from "../../src/server/db/gtt.js";
import type oracledb from "oracledb";
import { FilterRowPartial, ReportRunnerView } from "../../src/web/views/runner/ReportRunnerView.js";
import { SqlBuilderView } from "../../src/web/views/builders/SqlBuilderView.js";

const authz: AuthorizationContext = {
  permittedColumns: new Map([
    [
      "STATUS",
      {
        columnKey: "STATUS",
        resultAlias: "STATUS",
        isSelectable: true,
        isDefaultOutput: true,
        isSortable: true,
        dataxDataType: "TEXT",
      },
    ],
  ]),
  permittedFilterFields: new Map([
    [
      "STATUS",
      {
        fieldKey: "STATUS",
        expression: '"STATUS"',
        dataxDataType: "TEXT",
        isCaseInsensitive: false,
        isLargeInputEnabled: false,
        allowedOperators: ["EQ", "IN", "NOT_IN"],
      },
    ],
  ]),
};

describe("Bind filtering (NJS-098) & Multi-value inputs", () => {
  it("drops unused adminBinds so node-oracledb never throws NJS-098", () => {
    const compiled = compileQuery({
      adminSql: "SELECT STATUS FROM T WHERE CODE = :USED_PARAM",
      filterMode: "WRAP",
      authz,
      adminBinds: { USED_PARAM: "A", UNUSED_PARAM: "B" },
      page: 1,
      pageSize: 50,
    });

    expect(compiled.bindParams).toHaveProperty("USED_PARAM", "A");
    expect(compiled.bindParams).not.toHaveProperty("UNUSED_PARAM");
  });

  it("splits comma and newline separated strings for IN / NOT_IN operators", () => {
    const compiled = compileQuery({
      adminSql: "SELECT STATUS FROM T",
      filterMode: "WRAP",
      authz,
      filterTree: {
        type: "group",
        logic: "AND",
        children: [{ type: "condition", fieldKey: "STATUS", operator: "IN", value: "OPEN, CLOSED\nPENDING" }],
      },
      page: 1,
      pageSize: 50,
    });

    expect(compiled.sql).toContain('"STATUS" IN (:dz_b0, :dz_b1, :dz_b2)');
    expect(compiled.bindParams.dz_b0).toBe("OPEN");
    expect(compiled.bindParams.dz_b1).toBe("CLOSED");
    expect(compiled.bindParams.dz_b2).toBe("PENDING");
  });

  it("renders textarea for IN filters and isMultiValue parameters", () => {
    const rowHtml = String(
      FilterRowPartial({
        reportId: "rpt-1",
        index: 0,
        fieldKey: "STATUS",
        operator: "IN",
        value: "A, B",
        filterFields: [{ fieldKey: "STATUS", displayLabel: "Status", dataxDataType: "TEXT", operators: ["EQ", "IN"] }],
      })
    );
    expect(rowHtml).toContain("<textarea");
    expect(rowHtml).toContain("Comma or newline separated values");

    const runnerHtml = String(
      ReportRunnerView({
        definition: {
          reportId: "rpt-1",
          reportCode: "R1",
          reportName: "Test",
          description: null,
          versionId: "v1",
          versionNumber: 1,
          columns: [
            {
              columnKey: "STATUS",
              displayLabel: "Status",
              dataxDataType: "TEXT",
              isSelectable: true,
              isDefaultOutput: true,
              isSortable: true,
            },
          ],
          filterFields: [],
          parameters: [
            {
              paramName: "P_CODES",
              displayLabel: "Codes",
              dataxDataType: "TEXT",
              isRequired: false,
              isMultiValue: true,
              defaultValue: null,
              uiControl: "TEXT",
            },
          ],
        },
      })
    );
    expect(runnerHtml).toContain("(multi-value)");
    expect(runnerHtml).toContain("<textarea");
  });

  it("expands multiValueParams in compileQuery and renders Multi-Value checkbox in SqlBuilderView", () => {
    const compiled = compileQuery({
      adminSql: "SELECT STATUS FROM T WHERE STATUS IN (:P_CODES)",
      filterMode: "WRAP",
      authz,
      adminBinds: { P_CODES: "OPEN, CLOSED\nHOLD" },
      multiValueParams: ["P_CODES"],
      page: 1,
      pageSize: 50,
    });
    expect(compiled.sql).toContain("IN (:P_CODES_mv0, :P_CODES_mv1, :P_CODES_mv2)");
    expect(compiled.bindParams.P_CODES_mv0).toBe("OPEN");
    expect(compiled.bindParams.P_CODES_mv1).toBe("CLOSED");
    expect(compiled.bindParams.P_CODES_mv2).toBe("HOLD");
    expect(compiled.bindParams).not.toHaveProperty("P_CODES");

    const sqlBuilderHtml = String(
      SqlBuilderView({
        draft: {
          versionId: "v1",
          reportId: "r1",
          versionNumber: 1,
          status: "DRAFT",
          sqlMode: "WRAP",
          sqlText: "SELECT STATUS FROM T WHERE STATUS IN (:P_CODES)",
          columns: [],
          parameters: [
            {
              paramName: "P_CODES",
              displayLabel: "Status Codes",
              dataxDataType: "TEXT",
              isRequired: true,
              isMultiValue: true,
              defaultValue: null,
            },
          ],
        },
      })
    );
    expect(sqlBuilderHtml).toContain("Parameters (:BIND_NAME)");
    expect(sqlBuilderHtml).toContain("Multi-Value");
    expect(sqlBuilderHtml).toContain('name="parameters[0][isMultiValue]"');
  });

  it("loads >1000 multi-value parameters into GTTs and compiles subquery binds", async () => {
    const executeMany = vi.fn(async () => ({ rowsAffected: 1500 }));
    const mockConn = { executeMany } as unknown as oracledb.Connection;
    const bigList = Array.from({ length: 1500 }, (_, i) => String(i + 1)).join("\n");

    const gttParams = await prepareLargeMultiValueGtts(
      mockConn,
      "exec-123",
      { P_CUSTOMER_ID: bigList },
      [{ paramName: "P_CUSTOMER_ID", isMultiValue: true, dataxDataType: "NUMBER" }]
    );

    expect(executeMany).toHaveBeenCalledTimes(1);
    expect(gttParams.P_CUSTOMER_ID).toEqual({
      table: "DZ_TMP_NUMBER",
      executionId: "exec-123",
      setRef: "P_CUSTOMER_ID",
    });

    const compiled = compileQuery({
      adminSql: "SELECT STATUS FROM T WHERE CUSTOMER_ID IN (:P_CUSTOMER_ID)",
      filterMode: "WRAP",
      authz,
      adminBinds: { P_CUSTOMER_ID: bigList },
      multiValueParams: ["P_CUSTOMER_ID"],
      gttParams,
      page: 1,
      pageSize: 50,
    });

    expect(compiled.sql).toContain(
      "SELECT VAL FROM DZ_TMP_NUMBER WHERE EXECUTION_ID = :P_CUSTOMER_ID_gtt_exec AND SET_REF = :P_CUSTOMER_ID_gtt_ref"
    );
    expect(compiled.bindParams.P_CUSTOMER_ID_gtt_exec).toBe("exec-123");
    expect(compiled.bindParams.P_CUSTOMER_ID_gtt_ref).toBe("P_CUSTOMER_ID");
  });
});
