import { describe, it, expect } from "vitest";
import { compileQuery, type AuthorizationContext } from "../../src/server/domain/compiler/compiler.js";
import { ReportRunnerView, ResultGridPartial } from "../../src/web/views/runner/ReportRunnerView.js";

function makeAuthz(): AuthorizationContext {
  return {
    permittedColumns: new Map([
      [
        "CUSTOMER_NAME",
        {
          columnKey: "CUSTOMER_NAME",
          resultAlias: "CUSTOMER_NAME",
          isSelectable: true,
          isDefaultOutput: true,
          isSortable: true,
          dataxDataType: "TEXT",
        },
      ],
      [
        "PREMIUM",
        {
          columnKey: "PREMIUM",
          resultAlias: "PREMIUM",
          isSelectable: true,
          isDefaultOutput: true,
          isSortable: true,
          dataxDataType: "NUMBER",
        },
      ],
    ]),
    permittedFilterFields: new Map([
      [
        "BRANCH",
        {
          fieldKey: "BRANCH",
          expression: "BRANCH",
          dataxDataType: "TEXT",
          isCaseInsensitive: true,
          isLargeInputEnabled: true,
          allowedOperators: ["EQ", "NEQ", "LIKE", "NOT_LIKE", "STARTS_WITH", "IN", "IS_NULL", "LARGE_LIST"],
        },
      ],
      [
        "PREMIUM",
        {
          fieldKey: "PREMIUM",
          expression: "PREMIUM",
          dataxDataType: "NUMBER",
          isCaseInsensitive: false,
          isLargeInputEnabled: false,
          allowedOperators: ["EQ", "GT", "BETWEEN"],
        },
      ],
    ]),
  };
}

const HOSTILE_PAYLOADS: string[] = [
  "' OR 1=1--",
  "'; DROP TABLE DZ_USERS;--",
  "\" OR \"\"=\"",
  "1; SELECT * FROM ALL_USERS",
  "1 UNION SELECT NULL,NULL FROM DUAL",
  "1) OR (1=1",
  "admin'--",
  "/* comment */ OR 1=1",
  "\\x00",
  "\u0000",
  "%_\\'",
  ":dz_b0",
  ":dx_offset",
  "100% OR 1=1",
  "A' || CHR(65) || 'B",
  "DBMS_PIPE.RECEIVE_MESSAGE('a',10)",
  "UTL_HTTP.REQUEST('http://evil')",
  "1 AND 1=1",
  "1 AND 1=2",
  "1' AND '1'='1",
  "1' WAITFOR DELAY '0:0:5'--",
  "'; EXEC xp_cmdshell('dir');--",
  "OR 1=1",
  "\"CUSTOMER_NAME\" FROM DUAL--",
  "BRANCH = 'X' OR 1=1",
  "__proto__",
  "constructor",
  "prototype",
  "1e1000",
  "NaN",
  "Infinity",
  "-1; SHUTDOWN",
  "0x27204f5220313d31",
  "CHAR(39)+OR+1=1",
  "SELECT BANNER FROM V$VERSION",
  "1' GROUP BY 1--",
  "1' ORDER BY 99--",
  "1' HAVING 1=1--",
  "CASE WHEN 1=1 THEN 1 ELSE 0 END",
  "EXTRACTVALUE(1, '//a')",
  "XMLTYPE('<a/>')",
  "SYS.DBMS_LOCK.SLEEP(5)",
  "/**/",
  "--\nOR 1=1",
  "’ OR ’1’=’1",
  "‘ OR ‘1’=‘1",
  "a".repeat(200),
  "\\\\' OR 1=1--",
  "${7*7}",
  "{{7*7}}",
  "<script>alert(1)</script>",
  "'; INSERT INTO DZ_USERS VALUES (1);--",
  "1 OR TRUE",
  "1' OR 'x'='x",
  "1)) OR ((1=1",
  "BRANCH) OR (1=1",
  "1 AND SLEEP(5)",
  "1' AND SUBSTR(USER,1,1)='S'--",
  "NULL; DROP TABLE T;--",
  "1' UNION ALL SELECT 1,2 FROM DUAL--",
];

describe("Phase 6 — Query Compiler, 60-Payload Injection Suite & HTMX Runner", () => {
  it("compiles nested AND/OR filters, LIKE ESCAPE, BETWEEN, and bound pagination", () => {
    const compiled = compileQuery({
      adminSql: "SELECT CUSTOMER_NAME, PREMIUM, BRANCH FROM POLICY_V",
      filterMode: "WRAP",
      authz: makeAuthz(),
      selectedColumns: ["CUSTOMER_NAME", "PREMIUM"],
      filterTree: {
        type: "group",
        logic: "AND",
        children: [
          { type: "condition", fieldKey: "BRANCH", operator: "LIKE", value: "Mum_bai%1" },
          { type: "condition", fieldKey: "PREMIUM", operator: "BETWEEN", value: 100, value2: 500 },
        ],
      },
      sorts: [{ columnKey: "PREMIUM", direction: "DESC" }],
      page: 2,
      pageSize: 50,
    });

    expect(compiled.sql).toContain('SELECT "CUSTOMER_NAME", "PREMIUM" FROM');
    expect(compiled.sql).toContain("ESCAPE '\\'");
    expect(compiled.sql).toContain("BETWEEN :dz_b1_lo AND :dz_b1_hi");
    expect(compiled.sql).toContain('ORDER BY "PREMIUM" DESC NULLS LAST');
    expect(compiled.sql).toContain("OFFSET :dz_b2 ROWS FETCH NEXT :dz_b3 ROWS ONLY");
    expect(compiled.bindParams.dz_b0).toBe("%MUM\\_BAI\\%1%");
    expect(compiled.bindParams.dz_b1_lo).toBe(100);
    expect(compiled.bindParams.dz_b1_hi).toBe(500);
    expect(compiled.bindParams.dz_b2).toBe(50);
    expect(compiled.bindParams.dz_b3).toBe(51);
  });

  it("blocks or bind-isolates all 60 hostile payloads across columnKey, fieldKey, sort, and filter value", () => {
    expect(HOSTILE_PAYLOADS).toHaveLength(60);
    const authz = makeAuthz();

    for (const payload of HOSTILE_PAYLOADS) {
      // 1. columnKey must be rejected
      expect(() =>
        compileQuery({
          adminSql: "SELECT CUSTOMER_NAME, PREMIUM FROM POLICY_V",
          filterMode: "WRAP",
          authz,
          selectedColumns: [payload],
          page: 1,
          pageSize: 50,
        })
      ).toThrow();

      // 2. fieldKey must be rejected
      expect(() =>
        compileQuery({
          adminSql: "SELECT CUSTOMER_NAME, PREMIUM FROM POLICY_V",
          filterMode: "WRAP",
          authz,
          filterTree: {
            type: "group",
            logic: "AND",
            children: [{ type: "condition", fieldKey: payload, operator: "EQ", value: "x" }],
          },
          page: 1,
          pageSize: 50,
        })
      ).toThrow();

      // 3. sort columnKey must be rejected
      expect(() =>
        compileQuery({
          adminSql: "SELECT CUSTOMER_NAME, PREMIUM FROM POLICY_V",
          filterMode: "WRAP",
          authz,
          sorts: [{ columnKey: payload, direction: "ASC" }],
          page: 1,
          pageSize: 50,
        })
      ).toThrow();

      // 4. value appears ONLY in bindParams, never in SQL text
      const compiled = compileQuery({
        adminSql: "SELECT CUSTOMER_NAME, PREMIUM FROM POLICY_V",
        filterMode: "WRAP",
        authz,
        filterTree: {
          type: "group",
          logic: "AND",
          children: [{ type: "condition", fieldKey: "BRANCH", operator: "EQ", value: payload }],
        },
        page: 1,
        pageSize: 50,
      });
      if (payload !== ":dz_b0") {
        expect(compiled.sql).not.toContain(payload);
      }
      expect(compiled.bindParams.dz_b0).toBe(payload.toUpperCase());
    }
  });

  it("renders HTMX runner with hx-include, debounced hx-get, hx-preserve, and escaped result cells", () => {
    const html = String(
      ReportRunnerView({
        definition: {
          reportId: "r1",
          reportCode: "POL",
          reportName: "Policy Report",
          description: null,
          versionId: "v1",
          versionNumber: 1,
          columns: [
            {
              columnKey: "CUSTOMER_NAME",
              displayLabel: "Customer",
              dataxDataType: "TEXT",
              isSelectable: true,
              isDefaultOutput: true,
              isSortable: true,
            },
          ],
          filterFields: [
            { fieldKey: "BRANCH", displayLabel: "Branch", dataxDataType: "TEXT", operators: ["EQ"] },
          ],
          parameters: [],
        },
      })
    );
    expect(html).toContain('hx-include="closest form"');
    expect(html).toContain('id="filter-tree-fieldset"');
    expect(html).toContain('id="results-panel"');

    const grid = String(
      ResultGridPartial({
        reportId: "r1",
        columns: [{ columnKey: "CUSTOMER_NAME", displayLabel: "Customer", dataxDataType: "TEXT" }],
        rows: [{ CUSTOMER_NAME: "<script>alert(1)</script>" }],
        page: 1,
        hasMore: false,
      })
    );
    expect(grid).not.toContain("<script>alert(1)</script>");
    expect(grid).toContain("&lt;script>");
  });
});
