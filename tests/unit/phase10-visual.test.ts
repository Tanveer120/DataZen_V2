import { describe, expect, it } from "vitest";
import { buildVisualQuery } from "../../src/server/domain/visual/queryBuilder.js";
import type { ApprovedDataSourceCatalog, VisualDefinition } from "../../src/server/domain/visual/schema.js";
import { VisualBuilderView } from "../../src/web/views/builders/VisualBuilderView.js";
import { ReportRunnerView } from "../../src/web/views/runner/ReportRunnerView.js";

const catalog: ApprovedDataSourceCatalog = new Map([
  [
    "ds-cust",
    {
      sourceId: "ds-cust",
      oracleOwner: "SALES",
      oracleName: "V_CUSTOMERS",
      columns: new Map([
        ["CUST_ID", "NUMBER"],
        ["CUST_NAME", "TEXT"],
        ["STATUS", "TEXT"],
      ]),
    },
  ],
  [
    "ds-ord",
    {
      sourceId: "ds-ord",
      oracleOwner: "SALES",
      oracleName: "V_ORDERS",
      columns: new Map([
        ["ORDER_ID", "NUMBER"],
        ["CUST_ID", "NUMBER"],
        ["AMOUNT", "NUMBER"],
      ]),
    },
  ],
]);

describe("Phase 10: Visual Report Builder", () => {
  it("builds deterministic bind-only joined SQL with GROUP BY and ORDER BY", () => {
    const def: VisualDefinition = {
      baseTable: { sourceId: "ds-cust", oracleOwner: "SALES", oracleName: "V_CUSTOMERS", alias: "T0" },
      joins: [
        {
          joinType: "LEFT",
          leftAlias: "T0",
          leftColumn: "CUST_ID",
          rightSourceId: "ds-ord",
          rightOracleOwner: "SALES",
          rightOracleName: "V_ORDERS",
          rightAlias: "T1",
          rightColumn: "CUST_ID",
        },
      ],
      columns: [
        {
          tableAlias: "T0",
          columnName: "CUST_NAME",
          columnKey: "CUST_NAME",
          displayLabel: "Customer",
          dataxDataType: "TEXT",
          aggregation: "NONE",
        },
        {
          tableAlias: "T1",
          columnName: "AMOUNT",
          columnKey: "TOTAL_SPEND",
          displayLabel: "Total Spend",
          dataxDataType: "NUMBER",
          aggregation: "SUM",
        },
      ],
      filterFields: [
        {
          fieldKey: "CUST_NAME",
          tableAlias: "T0",
          columnName: "CUST_NAME",
          displayLabel: "Customer",
          dataxDataType: "TEXT",
          isCaseInsensitive: true,
          allowedOperators: ["EQ", "CONTAINS"],
        },
      ],
      baseFilters: [{ tableAlias: "T0", columnName: "STATUS", operator: "EQ", value: "ACTIVE" }],
      parameters: [],
      defaultSorts: [{ columnKey: "TOTAL_SPEND", direction: "DESC" }],
    };

    const compiled = buildVisualQuery(def, catalog);
    expect(compiled.sql).toBe(
      [
        `SELECT "T0"."CUST_NAME" AS "CUST_NAME", SUM("T1"."AMOUNT") AS "TOTAL_SPEND"`,
        `FROM "SALES"."V_CUSTOMERS" "T0"`,
        `LEFT JOIN "SALES"."V_ORDERS" "T1" ON "T0"."CUST_ID" = "T1"."CUST_ID"`,
        `WHERE "T0"."STATUS" = :dz_bf_0`,
        `GROUP BY "T0"."CUST_NAME"`,
        `ORDER BY "TOTAL_SPEND" DESC`,
      ].join("\n")
    );
    expect(compiled.bindParams).toEqual({ dz_bf_0: "ACTIVE" });
    expect(compiled.columns).toHaveLength(2);
    expect(compiled.filterFields[0]?.fieldKey).toBe("CUST_NAME");
  });

  it("supports WHERE_EQUI comma-join syntax (WHERE T0.COL = T1.COL)", () => {
    const def: VisualDefinition = {
      baseTable: { sourceId: "ds-cust", oracleOwner: "SALES", oracleName: "V_CUSTOMERS", alias: "T0" },
      joins: [
        {
          joinType: "WHERE_EQUI",
          leftAlias: "T0",
          leftColumn: "CUST_ID",
          rightSourceId: "ds-ord",
          rightOracleOwner: "SALES",
          rightOracleName: "V_ORDERS",
          rightAlias: "T1",
          rightColumn: "CUST_ID",
        },
      ],
      columns: [
        {
          tableAlias: "T0",
          columnName: "CUST_NAME",
          columnKey: "CUST_NAME",
          displayLabel: "Customer",
          dataxDataType: "TEXT",
        },
      ],
      filterFields: [],
      baseFilters: [],
      parameters: [],
      defaultSorts: [],
    };
    const compiled = buildVisualQuery(def, catalog);
    expect(compiled.sql).toBe(
      [
        `SELECT "T0"."CUST_NAME" AS "CUST_NAME"`,
        `FROM "SALES"."V_CUSTOMERS" "T0", "SALES"."V_ORDERS" "T1"`,
        `WHERE "T0"."CUST_ID" = "T1"."CUST_ID"`,
      ].join("\n")
    );
  });

  it("rejects >3 joins, join cycles, unapproved columns, and SQL injection identifiers", () => {
    const base: VisualDefinition = {
      baseTable: { sourceId: "ds-cust", oracleOwner: "SALES", oracleName: "V_CUSTOMERS", alias: "T0" },
      joins: [],
      columns: [
        {
          tableAlias: "T0",
          columnName: "CUST_ID",
          columnKey: "CUST_ID",
          displayLabel: "ID",
          dataxDataType: "NUMBER",
        },
      ],
      filterFields: [],
      baseFilters: [],
      parameters: [],
      defaultSorts: [],
    };

    // >3 joins rejected
    const fourJoins: VisualDefinition = {
      ...base,
      joins: [1, 2, 3, 4].map((i) => ({
        joinType: "INNER" as const,
        leftAlias: "T0",
        leftColumn: "CUST_ID",
        rightSourceId: "ds-ord",
        rightOracleOwner: "SALES",
        rightOracleName: "V_ORDERS",
        rightAlias: `T${i}`,
        rightColumn: "CUST_ID",
      })),
    };
    expect(() => buildVisualQuery(fourJoins, catalog)).toThrow(/at most 3 joins/i);

    // Cycle / self-alias rejected
    const cycleDef: VisualDefinition = {
      ...base,
      joins: [
        {
          joinType: "INNER",
          leftAlias: "T1",
          leftColumn: "CUST_ID",
          rightSourceId: "ds-ord",
          rightOracleOwner: "SALES",
          rightOracleName: "V_ORDERS",
          rightAlias: "T1",
          rightColumn: "CUST_ID",
        },
      ],
    };
    expect(() => buildVisualQuery(cycleDef, catalog)).toThrow(/cycle|not declared/i);

    // Unapproved column rejected
    const badColDef: VisualDefinition = {
      ...base,
      columns: [
        {
          tableAlias: "T0",
          columnName: "SECRET_SSN",
          columnKey: "SECRET_SSN",
          displayLabel: "Secret",
          dataxDataType: "TEXT",
        },
      ],
    };
    expect(() => buildVisualQuery(badColDef, catalog)).toThrow(/not present in approved data source/i);

    // Identifier injection rejected
    const sqliDef: VisualDefinition = {
      ...base,
      columns: [
        {
          tableAlias: "T0",
          columnName: "CUST_ID FROM DUAL--",
          columnKey: "CUST_ID",
          displayLabel: "ID",
          dataxDataType: "NUMBER",
        },
      ],
    };
    expect(() => buildVisualQuery(sqliDef, catalog)).toThrow(/Invalid column identifier/i);
  });

  it("renders VisualBuilderView 6-step wizard with read-only CodeMirror preview hook", () => {
    const html = String(
      VisualBuilderView({
        draft: {
          versionId: "ver-1",
          reportId: "rpt-1",
          versionNumber: 1,
          status: "DRAFT",
          sqlText: `SELECT "T0"."CUST_ID" AS "CUST_ID" FROM "SALES"."V_CUSTOMERS" "T0"`,
          visualDefinition: null,
          dataSources: [
            {
              sourceId: "ds-cust",
              oracleOwner: "SALES",
              oracleName: "V_CUSTOMERS",
              displayName: "Customers",
              columns: [{ columnName: "CUST_ID", dataxDataType: "NUMBER" }],
            },
          ],
        },
      })
    );
    expect(html).toContain("Visual Builder (v1)");
    expect(html).toContain("Visual builder steps");
    expect(html).toContain('data-sql-editor="true"');
    expect(html).toContain('data-readonly="true"');
    expect(html).toContain("Test (100 rows)");
    expect(html).toContain("Column-Connected Parameters");
  });

  it("generates WHERE clauses for column-connected single and multi-value parameters", () => {
    const def: VisualDefinition = {
      baseTable: { sourceId: "ds-cust", oracleOwner: "SALES", oracleName: "V_CUSTOMERS", alias: "T0" },
      joins: [],
      columns: [
        {
          tableAlias: "T0",
          columnName: "CUST_NAME",
          columnKey: "CUST_NAME",
          displayLabel: "Customer",
          dataxDataType: "TEXT",
        },
      ],
      filterFields: [],
      baseFilters: [],
      parameters: [
        {
          paramName: "P_STATUS",
          displayLabel: "Status",
          dataxDataType: "TEXT",
          isRequired: true,
          isMultiValue: true,
          defaultValue: null,
          tableAlias: "T0",
          columnName: "STATUS",
          matchType: "IN",
        },
        {
          paramName: "P_CUST_ID",
          displayLabel: "Customer ID",
          dataxDataType: "NUMBER",
          isRequired: false,
          isMultiValue: false,
          defaultValue: null,
          tableAlias: "T0",
          columnName: "CUST_ID",
          matchType: "EQ",
        },
      ],
      defaultSorts: [],
    };

    const compiled = buildVisualQuery(def, catalog);
    expect(compiled.sql).toContain(`"T0"."STATUS" IN (:P_STATUS)`);
    expect(compiled.sql).toContain(`(:P_CUST_ID IS NULL OR "T0"."CUST_ID" = :P_CUST_ID)`);
  });

  it("hides Filters fieldset in ReportRunnerView when no filterFields are configured", () => {
    const html = String(
      ReportRunnerView({
        definition: {
          reportId: "r-1",
          reportCode: "R1",
          reportName: "R1",
          description: null,
          versionId: "v-1",
          versionNumber: 1,
          allowedExports: ["xlsx"],
          allowedVisualizations: [],
          columns: [
            {
              columnKey: "CUST_NAME",
              displayLabel: "Customer",
              dataxDataType: "TEXT",
              isSelectable: true,
              isDefaultOutput: true,
              isSortable: true,
            },
          ],
          filterFields: [],
          parameters: [
            {
              paramName: "P_STATUS",
              displayLabel: "Status",
              dataxDataType: "TEXT",
              isRequired: true,
              isMultiValue: true,
              defaultValue: null,
              uiControl: "TEXT",
            },
          ],
        },
        templates: [],
      })
    );
    expect(html).toContain('name="parameters[P_STATUS]"');
    expect(html).toContain("(multi-value)");
    expect(html).not.toContain("<legend class=\"text-xs font-semibold px-1 text-[var(--ink-700)]\">Filters</legend>");
  });
});
