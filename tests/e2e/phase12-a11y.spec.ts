import { test, expect } from "@playwright/test";

test.describe("Phase 12: WCAG 2.1 AA Accessibility & Keyboard Navigation", () => {
  test.skip(!process.env.E2E_BASE_URL, "Requires running DataZen v2 server (E2E_BASE_URL)");

  test("scans Login, Library, Runner, and Templates with @axe-core/playwright and tests keyboard FilterBuilder", async ({
    page,
  }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    const baseUrl = process.env.E2E_BASE_URL!;

    for (const route of ["/login", "/reports", "/templates"]) {
      await page.goto(`${baseUrl}${route}`);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const severe = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(severe, `WCAG violations on ${route}`).toEqual([]);
    }

    if (process.env.E2E_REPORT_ID) {
      await page.goto(`${baseUrl}/reports/${process.env.E2E_REPORT_ID}/run`);
      const runnerResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const severe = runnerResults.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(severe).toEqual([]);

      // Keyboard-only pass on FilterBuilder "+ Condition"
      const addBtn = page.getByRole("button", { name: "+ Condition" });
      await addBtn.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#filter-row-0")).toBeVisible();
    }
  });
});
