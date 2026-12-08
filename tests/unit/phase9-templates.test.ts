import { describe, expect, it, vi } from "vitest";
import {
  evaluateTemplateCompatibility,
  type TargetVersionSchema,
  type TemplatePayload,
} from "../../src/server/domain/versioning/compatibility.js";
import { revalidateTemplatesForReport } from "../../src/server/services/compatibilityService.js";
import { TemplatesView, TemplateReconcileDialog } from "../../src/web/views/templates/TemplatesView.js";
import { ExecutionHistoryView } from "../../src/web/views/executions/ExecutionHistoryView.js";

const baseSchema: TargetVersionSchema = {
  versionId: "22222222-2222-2222-2222-222222222222",
  columns: [
    { columnKey: "CUST_ID", isSelectable: true, isSortable: true, isDefaultOutput: true },
    { columnKey: "CUST_NAME", isSelectable: true, isSortable: true, isDefaultOutput: true },
    { columnKey: "STATUS", isSelectable: true, isSortable: false, isDefaultOutput: false },
  ],
  filterFields: [
    { fieldKey: "STATUS", allowedOperators: ["EQ", "IN"], dataxDataType: "TEXT" },
    { fieldKey: "CUST_ID", allowedOperators: ["EQ", "GT"], dataxDataType: "NUMBER" },
  ],
  parameters: [{ paramName: "REGION", isRequired: false, defaultValue: "ALL" }],
};

describe("Phase 9: Saved Templates & Compatibility Engine", () => {
  it("returns VALID on matching same version and MIGRATED on matching newer version", () => {
    const payload: TemplatePayload = {
      selectedColumns: ["CUST_ID", "CUST_NAME"],
      filterTree: {
        type: "group",
        logic: "AND",
        children: [{ type: "condition", fieldKey: "STATUS", operator: "EQ", value: "ACTIVE" }],
      },
      sorts: [{ columnKey: "CUST_ID", direction: "ASC" }],
      parameters: { REGION: "WEST" },
    };

    const sameVer = evaluateTemplateCompatibility(payload, baseSchema, baseSchema.versionId);
    expect(sameVer.status).toBe("VALID");
    expect(sameVer.issues).toHaveLength(0);

    const newerVer = evaluateTemplateCompatibility(
      payload,
      baseSchema,
      "11111111-1111-1111-1111-111111111111"
    );
    expect(newerVer.status).toBe("MIGRATED");
    expect(newerVer.issues).toHaveLength(0);
  });

  it("auto-repairs dropped columns, filters, operators, sorts, and parameters as NEEDS_REVIEW", () => {
    const payload: TemplatePayload = {
      selectedColumns: ["CUST_ID", "OLD_COL"],
      filterTree: {
        type: "group",
        logic: "AND",
        children: [
          { type: "condition", fieldKey: "STATUS", operator: "CONTAINS", value: "ACT" },
          { type: "condition", fieldKey: "OLD_FIELD", operator: "EQ", value: "X" },
          { type: "condition", fieldKey: "CUST_ID", operator: "EQ", value: 42 },
        ],
      },
      sorts: [
        { columnKey: "STATUS", direction: "ASC" }, // not sortable anymore
        { columnKey: "CUST_NAME", direction: "DESC" },
      ],
      parameters: { REGION: "EAST", OBSOLETE_PARAM: "1" },
    };

    const res = evaluateTemplateCompatibility(payload, baseSchema, "11111111-1111-1111-1111-111111111111");
    expect(res.status).toBe("NEEDS_REVIEW");
    expect(res.repaired.selectedColumns).toEqual(["CUST_ID"]);
    expect(res.repaired.filterTree?.children).toHaveLength(1);
    expect(res.repaired.sorts).toEqual([{ columnKey: "CUST_NAME", direction: "DESC" }]);
    expect(res.repaired.parameters).toEqual({ REGION: "EAST" });
    expect(res.issues.map((i) => i.kind)).toEqual(
      expect.arrayContaining([
        "REMOVED_COLUMN",
        "INCOMPATIBLE_OPERATOR",
        "REMOVED_FILTER_FIELD",
        "REMOVED_SORT_COLUMN",
        "REMOVED_PARAMETER",
      ])
    );
    expect(res.issues.every((i) => i.autoRepaired)).toBe(true);
  });

  it("marks INVALID when no columns remain or a required parameter lacks value and default", () => {
    const schemaWithReq: TargetVersionSchema = {
      ...baseSchema,
      parameters: [{ paramName: "TENANT_ID", isRequired: true, defaultValue: null }],
    };

    const payload: TemplatePayload = {
      selectedColumns: ["DROPPED_ONLY"],
      filterTree: null,
      sorts: [],
      parameters: {},
    };

    const res = evaluateTemplateCompatibility(payload, schemaWithReq);
    expect(res.status).toBe("INVALID");
    expect(res.issues.some((i) => i.kind === "NO_COLUMNS_REMAINING" && !i.autoRepaired)).toBe(true);
    expect(res.issues.some((i) => i.kind === "MISSING_REQUIRED_PARAMETER" && !i.autoRepaired)).toBe(true);
  });

  it("batch-revalidates templates inside publish transaction", async () => {
    const tplId = Buffer.from("33333333333333333333333333333333", "hex");
    const v1 = Buffer.from("11111111111111111111111111111111", "hex");
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_REPORT_COLUMNS")) {
        return {
          rows: [{ COLUMN_KEY: "CUST_ID", IS_SELECTABLE: "Y", IS_SORTABLE: "Y", IS_DEFAULT_OUTPUT: "Y" }],
        };
      }
      if (sql.includes("FROM DZ_REPORT_FILTER_FIELDS")) return { rows: [] };
      if (sql.includes("FROM DZ_REPORT_FILTER_OPERATORS")) return { rows: [] };
      if (sql.includes("FROM DZ_REPORT_PARAMETERS")) return { rows: [] };
      if (sql.includes("FROM DZ_REPORT_TEMPLATES")) {
        return {
          rows: [
            {
              TEMPLATE_ID: tplId,
              VERSION_ID: v1,
              SELECTED_COLUMNS_JSON: JSON.stringify(["CUST_ID", "REMOVED_COL"]),
              FILTER_TREE_JSON: null,
              SORTS_JSON: "[]",
              PARAMETERS_JSON: "{}",
            },
          ],
        };
      }
      return { rowsAffected: 1 };
    });

    const summary = await revalidateTemplatesForReport(
      { execute } as never,
      "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      "22222222-2222-2222-2222-222222222222"
    );

    expect(summary).toEqual({ checked: 1, valid: 0, migrated: 0, needsReview: 1, invalid: 0 });
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE DZ_REPORT_TEMPLATES"),
      expect.arrayContaining(["NEEDS_REVIEW"])
    );
  });

  it("renders TemplatesView, TemplateReconcileDialog, and ExecutionHistoryView safely", () => {
    const html = String(
      TemplatesView({
        templates: [
          {
            templateId: "tpl-1",
            reportId: "rpt-1",
            reportName: "Sales <script>alert(1)</script>",
            reportCode: "SALES_01",
            versionId: "ver-1",
            templateName: "Q4 View",
            description: null,
            compatibilityStatus: "NEEDS_REVIEW",
            diagnostics: [],
            updatedAt: "2026-12-03T10:00:00.000Z",
          },
        ],
      })
    );
    expect(html).toContain("Auto-Repair & Open");
    expect(html).not.toContain("<script>alert(1)</script>");

    const dialogHtml = String(
      TemplateReconcileDialog({
        templateId: "tpl-2",
        templateName: "Broken Template",
        reportId: "rpt-1",
        diagnostics: [
          {
            kind: "NO_COLUMNS_REMAINING",
            target: "selectedColumns",
            message: "No columns left",
            autoRepaired: false,
          },
        ],
      })
    );
    expect(dialogHtml).toContain("Template Needs Reconciliation: Broken Template");
    expect(dialogHtml).toContain("NO_COLUMNS_REMAINING");

    const execHtml = String(
      ExecutionHistoryView({
        executions: [
          {
            executionId: "ex-1",
            reportId: "rpt-1",
            reportName: "Sales",
            reportCode: "SALES_01",
            versionNumber: 2,
            status: "SUCCESS",
            rowCount: 150,
            elapsedMs: 42,
            isTruncated: false,
            errorMessage: null,
            createdAt: "2026-12-03T10:00:00.000Z",
          },
        ],
      })
    );
    expect(execHtml).toContain("Execution History");
    expect(execHtml).toContain("42 ms");
  });
});
