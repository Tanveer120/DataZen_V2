import { describe, expect, it } from "vitest";
import { DashboardView } from "../../src/web/views/DashboardView.js";
import { BuilderSelectView } from "../../src/web/views/reports/BuilderSelectView.js";
import { ReportLibraryView } from "../../src/web/views/reports/ReportLibraryView.js";

describe("v1 -> v2 Feature Parity Views", () => {
  it("renders DashboardView with role-scoped quick actions and admin system status", () => {
    const adminHtml = String(
      DashboardView({
        username: "Dev System Admin",
        permissions: ["report.run", "report.create", "datasource.manage", "role.manage"],
        status: {
          oracleOk: true,
          oracleLatencyMs: 7,
          poolInUse: 1,
          poolOpen: 4,
          rssMb: 88,
          uptimeSec: 120,
        },
      })
    );
    expect(adminHtml).toContain("Dashboard");
    expect(adminHtml).toContain("+ New Report");
    expect(adminHtml).toContain("Data Sources");
    expect(adminHtml).toContain("System Status");
    expect(adminHtml).toContain("ONLINE");
    expect(adminHtml).toContain("Sign Out");

    const userHtml = String(
      DashboardView({
        username: "Analyst",
        permissions: ["report.run"],
      })
    );
    expect(userHtml).not.toContain("+ New Report");
    expect(userHtml).not.toContain("System Status");
  });

  it("renders BuilderSelectView with Visual and SQL builder cards", () => {
    const html = String(BuilderSelectView({ username: "Admin" }));
    expect(html).toContain("Choose Report Builder");
    expect(html).toContain("Start Visual Builder");
    expect(html).toContain("Start SQL Query Builder");
  });

  it("renders ReportLibraryView with category filter, favorites toggle, star badge, and edit/run actions", () => {
    const html = String(
      ReportLibraryView({
        reports: [
          {
            reportId: "r1",
            reportCode: "SALES_01",
            reportName: "Monthly Sales",
            description: null,
            categoryName: "Finance",
            ownerUserId: "u1",
            isRestricted: false,
            canEdit: true,
            currentVersionId: "v1",
            currentVersionNumber: 1,
            currentVersionStatus: "PUBLISHED",
            currentReportMode: "VISUAL",
            isArchived: false,
          },
        ],
        canCreate: true,
        categories: ["Finance", "Operations"],
        category: "Finance",
        favoritesOnly: true,
        favoriteIds: new Set(["r1"]),
      })
    );
    expect(html).toContain("All Categories");
    expect(html).toContain("Favorites only");
    expect(html).toContain("★");
    expect(html).toContain("/reports/r1/build-visual");
    expect(html).toContain("/reports/r1/run");
  });
});
