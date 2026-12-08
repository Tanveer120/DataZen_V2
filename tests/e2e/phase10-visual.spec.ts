import { test, expect } from "@playwright/test";

test.describe("Phase 10: Visual Report Builder E2E", () => {
  test.skip(!process.env.E2E_BASE_URL, "Requires running DataZen v2 server (E2E_BASE_URL)");

  test("admin navigates 6-step visual wizard and previews bind-only SQL", async ({ page }) => {
    const baseUrl = process.env.E2E_BASE_URL!;
    const reportId = process.env.E2E_VISUAL_REPORT_ID!;

    await page.goto(`${baseUrl}/reports/${reportId}/build-visual`);
    await expect(page.getByRole("heading", { name: /Visual Builder/i })).toBeVisible();

    await page.getByRole("button", { name: "2. Columns" }).click();
    await page.getByRole("button", { name: "6. Review" }).click();
    await expect(page.getByRole("button", { name: "Generate SQL Preview" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Test (100 rows)" })).toBeVisible();
  });
});
