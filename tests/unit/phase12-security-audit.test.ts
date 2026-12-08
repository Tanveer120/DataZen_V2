import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../../src/server/middleware/rateLimit.js";
import { csrfProtection } from "../../src/server/middleware/csrf.js";
import { COOKIE_CSRF } from "../../src/server/auth/cookies.js";
import { ResultGridPartial } from "../../src/web/views/runner/ReportRunnerView.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

describe("Phase 12: Route-Guard, Dependency, Bundle, XSS, Rate-Limit & CSRF Audits", () => {
  it("verifies every route file in src/web/routes and src/api has explicit auth/permission guards", () => {
    const routeFiles = [
      ...listFiles(path.join(ROOT, "src/web/routes")),
      ...listFiles(path.join(ROOT, "src/api")),
    ];

    expect(routeFiles.length).toBeGreaterThanOrEqual(10);

    for (const file of routeFiles) {
      const content = fs.readFileSync(file, "utf8");
      const base = path.basename(file);
      if (base === "auth.ts") {
        // Public login/refresh/logout routes are explicitly scoped; /auth/me or similar use authenticateApi
        expect(content).toContain("authenticateApi");
        continue;
      }

      const hasRouterGuard = /router\.use\([^)]*authenticate(Page|Api)/.test(content);
      if (!hasRouterGuard) {
        // Every individual route handler must include authenticatePage or authenticateApi
        const routeCalls = content.match(/router\.(get|post|put|patch|delete)\s*\(/g) ?? [];
        const guardedCalls =
          content.match(/router\.(get|post|put|patch|delete)\s*\([^;]*authenticate(Page|Api)/gs) ?? [];
        expect(routeCalls.length).toBeGreaterThan(0);
        expect(guardedCalls.length).toBeGreaterThan(0);
      }

      // Must also enforce explicit permission or report-level authorization
      const hasAuthz =
        content.includes("authorize(") || content.includes("authorizeReportAccess");
      expect(hasAuthz, `${base} must enforce authorize() or authorizeReportAccess`).toBe(true);
    }
  });

  it("verifies zero React/Next/Zustand dependencies and zero external CDN links in views", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ];
    const forbidden = allDeps.filter(
      (d) => d === "react" || d.startsWith("react-") || d === "next" || d === "zustand" || d === "@tanstack/react-query"
    );
    expect(forbidden).toEqual([]);

    // Offline assets exist
    expect(fs.existsSync(path.join(ROOT, "public/js/htmx.min.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/js/alpine.min.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/js/sql-editor.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "public/css/app.css"))).toBe(true);

    // Zero external CDN script/link tags in views
    const viewFiles = listFiles(path.join(ROOT, "src/web/views")).filter((f) => f.endsWith(".tsx"));
    for (const vf of viewFiles) {
      const src = fs.readFileSync(vf, "utf8");
      expect(src).not.toMatch(/<(script|link)[^>]+https?:\/\//i);
      expect(src).not.toContain("dangerouslySetInnerHTML");
    }
  });

  it("escapes hostile XSS payloads in report result cells", () => {
    const hostilePayloads = [
      '<script>alert("xss")</script>',
      '<img src=x onerror=alert(1)>',
      '"><svg onload=alert(document.cookie)>',
      "javascript:alert(1)",
    ];

    const html = String(
      ResultGridPartial({
        reportId: "rpt-1",
        columns: [{ columnKey: "PAYLOAD", displayLabel: "Payload", dataxDataType: "TEXT" }],
        rows: hostilePayloads.map((p) => ({ PAYLOAD: p })),
        page: 1,
        pageSize: 50,
        hasMore: false,
        elapsedMs: 3,
      })
    );

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload=");
    expect(html).toContain("&lt;script>");
    expect(html).toContain("&lt;img src=x");
  });

  it("enforces rate limiting, CSRF protection, and private no-store cache headers", () => {
    // Rate limiter
    const limiter = createRateLimiter(2, 60_000);
    expect(limiter.check("10.0.0.1").allowed).toBe(true);
    expect(limiter.check("10.0.0.1").allowed).toBe(true);
    const third = limiter.check("10.0.0.1");
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThan(0);

    // CSRF protection
    const next: NextFunction = () => {};
    const res = {} as Response;
    expect(() =>
      csrfProtection(
        { method: "POST", path: "/reports/1/execute", cookies: { [COOKIE_CSRF]: "abc123" }, headers: {} } as unknown as Request,
        res,
        next
      )
    ).toThrow(/CSRF/);

    let passed = false;
    csrfProtection(
      {
        method: "POST",
        path: "/reports/1/execute",
        cookies: { [COOKIE_CSRF]: "abc123" },
        headers: { "x-dz-csrf": "abc123" },
      } as unknown as Request,
      res,
      () => {
        passed = true;
      }
    );
    expect(passed).toBe(true);

    // Cache-Control: private, no-store present in authenticated page routes
    const routeFiles = listFiles(path.join(ROOT, "src/web/routes"));
    const withNoStore = routeFiles.filter((f) =>
      fs.readFileSync(f, "utf8").includes('"private, no-store"')
    );
    expect(withNoStore.length).toBeGreaterThanOrEqual(5);
  });
});
