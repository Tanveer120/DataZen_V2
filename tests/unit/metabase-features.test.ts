import { describe, expect, it } from "vitest";
import { renderSvgChartHtml } from "../../src/server/domain/charts/svgChart.js";
import { BrowseDataView } from "../../src/web/views/browse/BrowseDataView.js";
import { DashboardDetailView, DashboardsListView } from "../../src/web/views/dashboards/DashboardsView.js";

const cols = [
  { columnKey: "REGION", displayLabel: "Region", dataxDataType: "TEXT" },
  { columnKey: "REVENUE", displayLabel: "Revenue", dataxDataType: "NUMBER" },
];

const rows = [
  { REGION: "North", REVENUE: 1200 },
  { REGION: "South<script>alert(1)</script>", REVENUE: 800 },
];

describe("Metabase-Inspired Features: SVG Charts, Browse Data & Dashboards", () => {
  it("renders KPI, BAR, LINE, and PIE SVG charts safely with XSS escaping", () => {
    const kpi = renderSvgChartHtml({ mode: "KPI", columns: cols, rows });
    expect(kpi).toContain("Total Revenue");
    expect(kpi).toContain("2,000");

    const bar = renderSvgChartHtml({ mode: "BAR", columns: cols, rows });
    expect(bar).toContain("<svg");
    expect(bar).toContain("<rect");
    expect(bar).not.toContain("<script>alert(1)</script>");
    expect(bar).toContain("&lt;script>");

    const line = renderSvgChartHtml({ mode: "LINE", columns: cols, rows });
    expect(line).toContain("<polyline");

    const pie = renderSvgChartHtml({ mode: "PIE", columns: cols, rows });
    expect(pie).toContain("<path");
  });

  it("renders BrowseDataView with approved sources, schema, and sample preview", () => {
    const html = String(
      BrowseDataView({
        sources: [
          {
            sourceId: "ds-1",
            oracleOwner: "RPTAPP",
            oracleName: "DZ_GENMST_CUSTOMER",
            objectType: "TABLE",
            displayName: "DZ Customer Master",
            description: null,
            isActive: true,
            lastIntrospectAt: null,
          },
        ],
        selected: {
          sourceId: "ds-1",
          oracleOwner: "RPTAPP",
          oracleName: "DZ_GENMST_CUSTOMER",
          objectType: "TABLE",
          displayName: "DZ Customer Master",
          description: null,
          isActive: true,
          lastIntrospectAt: null,
        },
        columns: [
          {
            dsColumnId: "c1",
            columnName: "CUST_ID",
            oracleDataType: "NUMBER",
            dataxDataType: "NUMBER",
            isNullable: false,
            columnOrder: 1,
          },
        ],
        sampleColumns: ["CUST_ID"],
        sampleRows: [{ CUST_ID: 101 }],
        canCreate: true,
      })
    );

    expect(html).toContain("Browse Data");
    expect(html).toContain("DZ Customer Master");
    expect(html).toContain("CUST_ID");
    expect(html).toContain("101");
  });

  it("renders DashboardsListView and DashboardDetailView with HTMX card loaders", () => {
    const listHtml = String(
      DashboardsListView({
        dashboards: [
          {
            dashboardId: "d1",
            title: "Exec Overview",
            description: "KPIs",
            isShared: true,
            cardCount: 2,
            updatedAt: "2026-12-04T10:00:00.000Z",
          },
        ],
      })
    );
    expect(listHtml).toContain("Exec Overview");
    expect(listHtml).toContain("2 cards");

    const detailHtml = String(
      DashboardDetailView({
        dashboard: {
          dashboardId: "d1",
          title: "Exec Overview",
          description: null,
          ownerUserId: "u1",
          isShared: true,
          cards: [
            {
              cardId: "card-1",
              dashboardId: "d1",
              reportId: "r1",
              reportName: "Sales",
              title: "Sales KPI",
              vizType: "KPI",
              xColumn: null,
              yColumn: null,
              colSpan: 1,
              displayOrder: 1,
            },
          ],
        },
        reports: [],
      })
    );
    expect(detailHtml).toContain('hx-get="/dashboards/d1/cards/card-1/render"');
    expect(detailHtml).toContain('hx-trigger="load"');
  });
});
