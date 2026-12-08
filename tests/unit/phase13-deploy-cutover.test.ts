import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { checkHealth } from "../../deploy/healthcheck.js";
import {
  reconcileV1Users,
  renderCutoverUserMapMarkdown,
} from "../../database/scripts/reconcile-v1-users.js";
import { migrateFromV1 } from "../../database/scripts/migrate-from-v1.js";

const require = createRequire(import.meta.url);

describe("Phase 13: Packaging, Windows Setup & v1 -> v2 Cutover", () => {
  it("configures PM2 ecosystem in fork mode with 1 instance, UV_THREADPOOL_SIZE=32, and 1536MB heap", () => {
    const eco = require("../../deploy/ecosystem.config.cjs") as {
      apps: Array<{
        exec_mode: string;
        instances: number;
        node_args: string;
        env: Record<string, string>;
      }>;
    };
    const app = eco.apps[0]!;
    expect(app.exec_mode).toBe("fork");
    expect(app.instances).toBe(1);
    expect(app.env.UV_THREADPOOL_SIZE).toBe("32");
    expect(app.node_args).toContain("--max-old-space-size=1536");
    expect(app.node_args).toContain("--env-file=C:\\DataZen\\config\\.env");
  });

  it("verifies deploy/healthcheck checkHealth on 200 ready and 503 degraded", async () => {
    const okRes = await checkHealth("http://localhost/api/ready", (async () =>
      new Response(JSON.stringify({ ready: true }), { status: 200 })) as typeof fetch);
    expect(okRes.ok).toBe(true);

    const downRes = await checkHealth("http://localhost/api/ready", (async () =>
      new Response(JSON.stringify({ ready: false }), { status: 503 })) as typeof fetch);
    expect(downRes.ok).toBe(false);
  });

  it("reconciles v1 sAMAccountName users against AD and renders cutover-user-map.md", async () => {
    const conn = {
      execute: vi.fn(async () => ({
        rows: [
          { USER_ID: 1, USERNAME: "jdoe" },
          { USER_ID: 2, USERNAME: "legacy_local" },
        ],
      })),
    };
    const directory = {
      authenticate: vi.fn(),
      lookupByUsername: vi.fn(async (u: string) =>
        u === "jdoe"
          ? {
              username: "jdoe",
              displayName: "Jane Doe",
              email: "jdoe@corp.local",
              adObjectGuid: "guid-1",
              sid: "S-1-5-21-1",
              groupDns: [],
              groupSids: [],
              disabled: false,
            }
          : null
      ),
    };

    const entries = await reconcileV1Users(conn as never, directory as never, "RPTAPP");
    expect(entries).toHaveLength(2);
    expect(entries[0]?.status).toBe("MATCHED");
    expect(entries[1]?.status).toBe("UNMATCHED");

    const md = renderCutoverUserMapMarkdown(entries);
    expect(md).toContain("Matched in AD: 1");
    expect(md).toContain("jdoe");
    expect(md).toContain("legacy_local");
  });

  it("migrates v1 reports, versions, templates, and favorites idempotently without password hashes", async () => {
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM RPTAPP.USERS")) {
        return { rows: [{ USER_ID: 10, USERNAME: "jdoe", DISPLAY_NAME: "Jane Doe", EMAIL: "jdoe@corp.local" }] };
      }
      if (sql.includes("FROM DZ_USERS WHERE UPPER(SAM_ACCOUNT_NAME)")) return { rows: [] };
      if (sql.includes("FROM DZ_USERS ORDER BY")) return { rows: [] };
      if (sql.includes("FROM RPTAPP.REPORTS")) {
        return {
          rows: [
            {
              REPORT_ID: 100,
              REPORT_CODE: "SALES_01",
              REPORT_NAME: "Sales",
              DESCRIPTION: null,
              OWNER_USER_ID: 10,
              IS_ARCHIVED: "N",
            },
          ],
        };
      }
      if (sql.includes("FROM DZ_REPORTS WHERE REPORT_CODE")) return { rows: [] };
      if (sql.includes("FROM RPTAPP.REPORT_VERSIONS")) {
        return {
          rows: [
            {
              VERSION_ID: 200,
              REPORT_ID: 100,
              VERSION_NUMBER: 1,
              STATUS: "PUBLISHED",
              REPORT_MODE: "SQL",
              SQL_MODE: "WRAP",
              SQL_TEXT: "SELECT 1 FROM DUAL",
              ROW_LIMIT: 10000,
              TIMEOUT_SECONDS: 120,
            },
          ],
        };
      }
      if (sql.includes("FROM DZ_REPORT_VERSIONS WHERE REPORT_ID")) return { rows: [] };
      if (sql.includes("FROM RPTAPP.REPORT_TEMPLATES")) {
        return {
          rows: [
            {
              REPORT_ID: 100,
              VERSION_ID: 200,
              USER_ID: 10,
              TEMPLATE_NAME: "Default",
              DESCRIPTION: null,
              PARAMETERS_JSON: "{}",
              FILTER_TREE_JSON: null,
              SORTS_JSON: "[]",
              SELECTED_COLUMNS: "[]",
            },
          ],
        };
      }
      if (sql.includes("FROM RPTAPP.REPORT_FAVORITES")) {
        return { rows: [{ REPORT_ID: 100, USER_ID: 10 }] };
      }
      if (sql.includes("SELECT COUNT(*) AS CNT")) return { rows: [{ CNT: 0 }] };
      return { rowsAffected: 1 };
    });
    const commit = vi.fn(async () => {});

    const summary = await migrateFromV1({ execute, commit } as never, "RPTAPP");
    expect(summary).toEqual({
      usersMapped: 1,
      dataSourcesMigrated: 0,
      dataSourceColumnsMigrated: 0,
      categoriesMigrated: 0,
      reportsMigrated: 1,
      versionsMigrated: 1,
      reportColumnsMigrated: 0,
      filterFieldsMigrated: 0,
      filterOperatorsMigrated: 0,
      parametersMigrated: 0,
      permissionsMigrated: 0,
      columnRestrictionsMigrated: 0,
      templatesMigrated: 1,
      favoritesMigrated: 1,
    });
    const allSql = execute.mock.calls.map((c) => String(c[0])).join("\n");
    expect(allSql).not.toContain("PASSWORD_HASH");
  });
});
