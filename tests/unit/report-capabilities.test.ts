import { describe, expect, it, vi } from "vitest";
import {
  parseAllowedExports,
  parseAllowedVisualizations,
  serializeAllowedExports,
  serializeAllowedVisualizations,
} from "../../src/server/domain/reports/reportCapabilities.js";
import { ResultGridPartial, ReportRunnerView } from "../../src/web/views/runner/ReportRunnerView.js";
import { AdminReportDetailView } from "../../src/web/views/admin/AdminReportsViews.js";
import { prepareAndStreamExport } from "../../src/server/services/exportService.js";
import { uuidToRaw } from "../../src/server/db/raw.js";
import type oracledb from "oracledb";
import type { Writable } from "node:stream";

describe("Report Capabilities — Export & Visualization Controls", () => {
  it("defaults to only xlsx export and no visualizations", () => {
    expect(parseAllowedExports(null)).toEqual(["xlsx"]);
    expect(parseAllowedExports(undefined)).toEqual(["xlsx"]);
    expect(parseAllowedExports("NONE")).toEqual([]);
    expect(parseAllowedExports("xlsx,csv")).toEqual(["xlsx", "csv"]);

    expect(parseAllowedVisualizations(null)).toEqual([]);
    expect(parseAllowedVisualizations(undefined)).toEqual([]);
    expect(parseAllowedVisualizations("NONE")).toEqual([]);
    expect(parseAllowedVisualizations("BAR,PIE")).toEqual(["BAR", "PIE"]);

    expect(serializeAllowedExports([])).toBe("NONE");
    expect(serializeAllowedExports(["xlsx", "json"])).toBe("xlsx,json");
    expect(serializeAllowedVisualizations([])).toBe("NONE");
    expect(serializeAllowedVisualizations(["bar", "kpi"])).toBe("BAR,KPI");
  });

  it("hides disallowed export buttons and chart mode buttons in ReportRunnerView and ResultGridPartial", () => {
    const htmlDefault = String(
      ReportRunnerView({
        definition: {
          reportId: "r-1",
          reportCode: "R1",
          reportName: "Sales",
          description: null,
          versionId: "v-1",
          versionNumber: 1,
          allowedExports: ["xlsx"],
          allowedVisualizations: [],
          columns: [{ columnKey: "AMT", displayLabel: "Amount", dataxDataType: "NUMBER", isSelectable: true, isDefaultOutput: true, isSortable: true }],
          filterFields: [],
          parameters: [],
        },
        templates: [],
      })
    );
    expect(htmlDefault).toContain("Export XLSX");
    expect(htmlDefault).not.toContain("Export CSV");
    expect(htmlDefault).not.toContain("Export JSON");

    const gridNoViz = String(
      ResultGridPartial({
        reportId: "r-1",
        columns: [{ columnKey: "AMT", displayLabel: "Amount", dataxDataType: "NUMBER" }],
        rows: [{ AMT: 100 }],
        allowedVisualizations: [],
        viewMode: "BAR",
      })
    );
    expect(gridNoViz).not.toContain("viewMode=BAR");
    expect(gridNoViz).not.toContain("viewMode=PIE");
    expect(gridNoViz).not.toContain("<svg");

    const gridBarOnly = String(
      ResultGridPartial({
        reportId: "r-1",
        columns: [
          { columnKey: "CAT", displayLabel: "Category", dataxDataType: "STRING" },
          { columnKey: "AMT", displayLabel: "Amount", dataxDataType: "NUMBER" },
        ],
        rows: [{ CAT: "A", AMT: 100 }],
        allowedVisualizations: ["BAR"],
        viewMode: "BAR",
      })
    );
    expect(gridBarOnly).toContain("viewMode=BAR");
    expect(gridBarOnly).not.toContain("viewMode=LINE");
    expect(gridBarOnly).toContain("<svg");
  });

  it("renders Export & Visualization Controls in AdminReportDetailView with xlsx checked and no viz checked by default", () => {
    const html = String(
      AdminReportDetailView({
        reportId: "r-1",
        versions: [],
        permissions: [],
      })
    );
    expect(html).toContain("Export &amp; Visualization Controls");
    expect(html).toMatch(/name="allowedExports"\s+value="xlsx"\s+checked/);
    expect(html).not.toMatch(/name="allowedExports"\s+value="csv"\s+checked/);
    expect(html).not.toMatch(/name="allowedVisualizations"[^>]*checked/);
  });

  it("blocks disallowed export format in prepareAndStreamExport", async () => {
    const reportId = "11111111-1111-4111-8111-111111111111";
    const versionId = "22222222-2222-4222-8222-222222222222";
    const mockConn = {
      execute: vi.fn(async () => ({
        rows: [
          {
            REPORT_CODE: "R1",
            ALLOWED_EXPORTS: "xlsx",
            VERSION_ID: uuidToRaw(versionId),
            STATUS: "PUBLISHED",
            SQL_MODE: "WRAP",
            SQL_TEXT: "SELECT 1 AS A FROM DUAL",
          },
        ],
      })),
    } as unknown as oracledb.Connection;

    await expect(
      prepareAndStreamExport(
        mockConn,
        {
          reportId,
          userId: "33333333-3333-4333-8333-333333333333",
          username: "user1",
          isAdmin: false,
          format: "csv",
        },
        {} as Writable,
        () => undefined
      )
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
