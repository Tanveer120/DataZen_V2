import { describe, it, expect } from "vitest";
import { validateAdminSql } from "../../src/server/domain/sqlmode/validator.js";
import { classifyWrappability } from "../../src/server/domain/sqlmode/classify.js";
import { computeColumnDiff } from "../../src/server/services/describeService.js";
import { SqlBuilderView } from "../../src/web/views/builders/SqlBuilderView.js";

describe("Phase 5 — SQL Mode Validator, Wrappability, Describe Diff & CodeMirror Isolation", () => {
  it("accepts valid SELECT/WITH queries and rejects trailing semicolons, DML, FOR UPDATE, and reserved binds", () => {
    expect(validateAdminSql("SELECT ID, NAME FROM POLICY_V WHERE BRANCH = :P_BRANCH", "WRAP").valid).toBe(true);
    expect(validateAdminSql("WITH c AS (SELECT 1 A FROM DUAL) SELECT A FROM c", "WRAP").valid).toBe(true);

    expect(validateAdminSql("SELECT 1 FROM DUAL;", "WRAP").errors[0]).toMatch(/trailing semicolon/i);
    expect(validateAdminSql("DELETE FROM USERS", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL FOR UPDATE", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL WHERE ID = :DX_1", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL WHERE ID = :DZ_1", "WRAP").valid).toBe(false);
  });

  it("enforces PLACEHOLDER token rules", () => {
    expect(validateAdminSql("SELECT 1 FROM DUAL", "PLACEHOLDER").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL WHERE 1=1 /* DATAX_FILTERS */", "PLACEHOLDER").valid).toBe(true);
    expect(
      validateAdminSql("SELECT 1 FROM DUAL WHERE 1=1 /* DATAX_FILTERS */ AND 2=2 /* DATAZEN_FILTERS */", "PLACEHOLDER")
        .valid
    ).toBe(false);
  });

  it("warns on top-level ORDER BY and classifies GROUP BY / OVER() as WRAP-WITH-CAVEAT", () => {
    const val = validateAdminSql("SELECT DEPT, COUNT(*) CNT FROM EMP GROUP BY DEPT ORDER BY DEPT", "WRAP");
    expect(val.valid).toBe(true);
    expect(val.warnings.some((w) => w.includes("ORDER BY"))).toBe(true);

    const cls = classifyWrappability("SELECT ROW_NUMBER() OVER (ORDER BY ID) RN FROM EMP");
    expect(cls.classification).toBe("WRAP-WITH-CAVEAT");
    expect(cls.warnings.length).toBeGreaterThan(0);
  });

  it("computes NEW / REMOVED / TYPE_CHANGED diff for Describe", () => {
    const diff = computeColumnDiff(
      [
        { columnName: "POLICY_NO", oracleDataType: "VARCHAR2", dataxDataType: "TEXT", isExpression: false },
        { columnName: "PREMIUM", oracleDataType: "NUMBER", dataxDataType: "NUMBER", isExpression: false },
      ],
      [
        { columnKey: "POLICY_NO", dataxDataType: "NUMBER" },
        { columnKey: "OLD_COL", dataxDataType: "TEXT" },
      ]
    );
    expect(diff.find((d) => d.columnName === "POLICY_NO")?.diffStatus).toBe("TYPE_CHANGED");
    expect(diff.find((d) => d.columnName === "PREMIUM")?.diffStatus).toBe("NEW");
    expect(diff.find((d) => d.columnName === "OLD_COL")?.diffStatus).toBe("REMOVED");
  });

  it("isolates #sql-editor outside HTMX swap panels and escapes SQL text", () => {
    const html = String(
      SqlBuilderView({
        draft: {
          versionId: "v1",
          reportId: "r1",
          versionNumber: 1,
          status: "DRAFT",
          sqlMode: "WRAP",
          sqlText: "SELECT '</textarea><script>alert(1)</script>' FROM DUAL",
          columns: [],
        },
      })
    );
    expect(html).toContain('id="sql-editor"');
    expect(html).toContain('id="describe-results-panel"');
    expect(html).toContain('id="test-results-panel"');
    expect(html).not.toContain("<script>alert(1)</script>");
    // #sql-editor appears before #describe-results-panel (outside its subtree)
    expect(html.indexOf('id="sql-editor"')).toBeLessThan(html.indexOf('id="describe-results-panel"'));
  });
});
