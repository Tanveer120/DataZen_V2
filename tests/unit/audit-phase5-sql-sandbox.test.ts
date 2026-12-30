import { describe, it, expect, vi, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type oracledb from "oracledb";
import { validateEnv } from "../../src/server/config/env.js";
import { validateAdminSql } from "../../src/server/domain/sqlmode/validator.js";
import { isRegistrableObject } from "../../src/server/domain/datasources/allowlist.js";
import { registerDataSource } from "../../src/server/services/dataSourceService.js";
import { compileQuery, type AuthorizationContext } from "../../src/server/domain/compiler/compiler.js";
import { validateAndNormalizeFilterTree } from "../../src/server/domain/filters/filterTree.js";
import { buildVisualQuery } from "../../src/server/domain/visual/queryBuilder.js";
import { validateJoins } from "../../src/server/domain/visual/joins.js";
import type { ApprovedDataSourceCatalog, VisualDefinition } from "../../src/server/domain/visual/schema.js";
import { truncateSessionGttsOrDestroy } from "../../src/server/db/gtt.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

const authz: AuthorizationContext = {
  permittedColumns: new Map([
    [
      "CUST_NAME",
      {
        columnKey: "CUST_NAME",
        resultAlias: "CUST_NAME",
        dataxDataType: "TEXT",
        isSelectable: true,
        isDefaultOutput: true,
        isSortable: true,
      },
    ],
  ]),
  permittedFilterFields: new Map([
    [
      "BRANCH",
      {
        fieldKey: "BRANCH",
        expression: '"BRANCH"',
        dataxDataType: "TEXT",
        isCaseInsensitive: false,
        isLargeInputEnabled: true,
        allowedOperators: ["EQ", "LARGE_LIST"],
      },
    ],
  ]),
};

describe("Phase 5 Audit Remediation — SQL Lexer, Sandboxed Execution & Allowlists", () => {
  it("handles Oracle q-quotes safely, rejects unclosed literals/comments, unbalanced parens, and trailing -- comments", () => {
    expect(validateAdminSql("SELECT q'[hello; -- world]' AS MSG FROM DUAL", "WRAP").valid).toBe(true);
    expect(validateAdminSql("SELECT nq'{nested [1]; DELETE}' AS MSG FROM DUAL", "WRAP").valid).toBe(true);
    expect(validateAdminSql("SELECT EXTRACT(YEAR FROM CREATED_AT) AS YR FROM RPTAPP.V_ORDERS", "WRAP").valid).toBe(true);

    // Breakout / unbalanced parens / trailing -- / unclosed literals
    expect(validateAdminSql("SELECT 1 FROM DUAL) \"DZ_BASE\" --", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL) UNION ALL SELECT 2 FROM DUAL(", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT q'[unclosed FROM DUAL", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT /* unclosed FROM DUAL", "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 'unclosed FROM DUAL", "WRAP").valid).toBe(false);
    expect(validateAdminSql('SELECT "UNCLOSED FROM DUAL', "WRAP").valid).toBe(false);
    expect(validateAdminSql("SELECT 1 FROM DUAL -- trailing comment", "WRAP").valid).toBe(false);
  });

  it("blocks expanded forbidden packages, @dblinks, and dictionary objects while allowing safe USER_ID columns", () => {
    const blocked = [
      "SELECT DBMS_LDAP.INIT('h', 389) FROM DUAL",
      "SELECT UTL_URL.ESCAPE('http://x') FROM DUAL",
      "SELECT DBMS_PIPE.RECEIVE_MESSAGE('a', 1) FROM DUAL",
      "SELECT SYS_CONTEXT('USERENV', 'CURRENT_USER') FROM DUAL",
      "SELECT XMLTYPE('<x/>') FROM DUAL",
      "SELECT * FROM RPTAPP.V_ORDERS@PROD_LINK",
      "SELECT * FROM DBA_USERS",
      "SELECT * FROM USER_TABLES",
      "SELECT * FROM V$VERSION",
      "SELECT * FROM DZ_USERS",
      'SELECT * FROM "DBA_USERS"',
    ];
    for (const q of blocked) {
      expect(validateAdminSql(q, "WRAP").valid).toBe(false);
    }

    // Legitimate business column USER_ID should pass!
    const ok = validateAdminSql("SELECT USER_ID, FULL_NAME FROM RPTAPP.V_CUSTOMERS", "WRAP", {
      approvedSources: new Set(["RPTAPP.V_CUSTOMERS"]),
      approvedUnqualifiedNames: new Set(["V_CUSTOMERS"]),
    });
    expect(ok.valid).toBe(true);

    // Unregistered table fails allowlist check when approvedSources provided
    const unregistered = validateAdminSql("SELECT * FROM HR.PAYROLL", "WRAP", {
      approvedSources: new Set(["RPTAPP.V_CUSTOMERS"]),
      approvedUnqualifiedNames: new Set(["V_CUSTOMERS"]),
    });
    expect(unregistered.valid).toBe(false);
    expect(unregistered.errors[0]).toMatch(/not an active approved DataZen data source/i);

    // CTEs and DUAL do not need DZ_DATA_SOURCES registration
    const cteOk = validateAdminSql(
      "WITH ACTIVE_C AS (SELECT ID FROM RPTAPP.V_CUSTOMERS) SELECT ID FROM ACTIVE_C",
      "WRAP",
      {
        approvedSources: new Set(["RPTAPP.V_CUSTOMERS"]),
        approvedUnqualifiedNames: new Set(["V_CUSTOMERS"]),
      }
    );
    expect(cteOk.valid).toBe(true);
  });

  it("validates APP_TIMEZONE and ORACLE_REPORT_USER/PASSWORD pair in validateEnv", () => {
    const baseEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      ORACLE_USER: "DZAPP",
      ORACLE_PASSWORD: "secret",
      SESSION_SECRET: "a".repeat(64),
      DOWNLOAD_TOKEN_SECRET: "b".repeat(64),
    };
    expect(validateEnv({ ...baseEnv, APP_TIMEZONE: "Asia/Kolkata" }).ok).toBe(true);
    expect(validateEnv({ ...baseEnv, APP_TIMEZONE: "+05:30" }).ok).toBe(true);
    expect(validateEnv({ ...baseEnv, APP_TIMEZONE: "UTC'; DROP TABLE DZ_USERS;--" }).ok).toBe(false);
    expect(validateEnv({ ...baseEnv, ORACLE_REPORT_USER: "DZ_RPT_READER" }).ok).toBe(false);
    expect(
      validateEnv({ ...baseEnv, ORACLE_REPORT_USER: "DZ_RPT_READER", ORACLE_REPORT_PASSWORD: "pw" }).ok
    ).toBe(true);
  });

  it("enforces isRegistrableObject, duplicate checks, and metadata Zod validation in dataSourceService", async () => {
    expect(isRegistrableObject("SYS", "DUAL", "DZAPP").ok).toBe(false);
    expect(isRegistrableObject("DZAPP", "DZ_USERS", "DZAPP").ok).toBe(false);
    expect(isRegistrableObject("APEX_240100", "WWV_FLOWS", "DZAPP").ok).toBe(false);
    expect(isRegistrableObject("RPTAPP", "DZ_SECRET", "DZAPP").ok).toBe(false);
    expect(isRegistrableObject("RPTAPP", "V_ORDERS", "DZAPP").ok).toBe(true);

    const dupConn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_DATA_SOURCES")) {
          return {
            rows: [
              {
                SOURCE_ID: Buffer.alloc(16, 1),
                ORACLE_OWNER: "RPTAPP",
                ORACLE_NAME: "V_ORDERS",
                OBJECT_TYPE: "VIEW",
                DISPLAY_NAME: "Orders",
                DESCRIPTION: null,
                IS_ACTIVE: "Y",
                LAST_INTROSPECT_AT: null,
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as oracledb.Connection;

    await expect(
      registerDataSource(dupConn, {
        oracleOwner: "RPTAPP",
        oracleName: "V_ORDERS",
        displayName: "Orders",
        actorUsername: "admin",
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "DATA_SOURCE_EXISTS" });

    await expect(
      registerDataSource(dupConn, {
        oracleOwner: "RPTAPP",
        oracleName: "V_ORDERS",
        displayName: "   ",
        actorUsername: "admin",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("hardens compiler binds, group.logic, PLACEHOLDER markers, newline-safe wrapping, and LARGE_LIST EXECUTION_ID", async () => {
    // Malicious group.logic rejected
    expect(() =>
      compileQuery({
        adminSql: "SELECT CUST_NAME FROM RPTAPP.V_CUSTOMERS",
        filterMode: "WRAP",
        authz,
        filterTree: {
          type: "group",
          logic: "AND 1=1 OR" as "AND",
          children: [{ type: "condition", fieldKey: "BRANCH", operator: "EQ", value: "MUM" }],
        },
        page: 1,
        pageSize: 50,
      })
    ).toThrow(/Invalid filter logic/i);

    // Reserved or undeclared adminBinds keys rejected
    expect(() =>
      compileQuery({
        adminSql: "SELECT CUST_NAME FROM RPTAPP.V_CUSTOMERS",
        filterMode: "WRAP",
        authz,
        adminBinds: { dz_b0: "evil" },
        page: 1,
        pageSize: 50,
      })
    ).toThrow(/Reserved or forbidden parameter name/i);

    expect(() =>
      compileQuery({
        adminSql: "SELECT CUST_NAME FROM RPTAPP.V_CUSTOMERS WHERE BRANCH = :P_BRANCH",
        filterMode: "WRAP",
        authz,
        declaredParameters: new Set(["P_BRANCH"]),
        adminBinds: { P_UNDECLARED: "evil" },
        page: 1,
        pageSize: 50,
      })
    ).toThrow(/Unknown report parameter/i);

    // PLACEHOLDER missing marker fails compile
    expect(() =>
      compileQuery({
        adminSql: "SELECT CUST_NAME FROM RPTAPP.V_CUSTOMERS",
        filterMode: "PLACEHOLDER",
        authz,
        page: 1,
        pageSize: 50,
      })
    ).toThrow(/missing the .* placeholder/i);

    // LARGE_LIST requires executionId and scopes by EXECUTION_ID
    const ll = compileQuery({
      adminSql: "SELECT CUST_NAME FROM RPTAPP.V_CUSTOMERS",
      filterMode: "WRAP",
      authz,
      executionId: "exec-123",
      filterTree: {
        type: "group",
        logic: "AND",
        children: [{ type: "condition", fieldKey: "BRANCH", operator: "LARGE_LIST", value: "set-abc" }],
      },
      page: 1,
      pageSize: 50,
    });
    expect(ll.sql).toContain("DZ_TMP_TEXT WHERE EXECUTION_ID = :dz_b0 AND SET_REF = :dz_b1");
    expect(ll.sql).toContain('\n) "DZ_BASE"');
    expect(ll.bindParams.dz_b0).toBe("exec-123");

    // Failed GTT cleanup marks connection dirty for pool drop
    const badConn = {
      execute: vi.fn(async () => {
        throw new Error("ORA-03114: not connected");
      }),
    } as unknown as oracledb.Connection;
    const onDirty = vi.fn();
    await truncateSessionGttsOrDestroy(badConn, "exec-123", onDirty);
    expect(onDirty).toHaveBeenCalledWith(badConn);
  });

  it("enforces validateTreeLimits before pruning and authorizeTree in validateAndNormalizeFilterTree", () => {
    const deep = {
      type: "group",
      logic: "AND",
      children: [
        {
          type: "group",
          logic: "AND",
          children: [
            {
              type: "group",
              logic: "AND",
              children: [{ type: "condition", fieldKey: "BRANCH", operator: "EQ", value: "" }],
            },
          ],
        },
      ],
    };
    // Empty values would prune away, so limit check BEFORE prune rejects deep trees
    expect(() => validateAndNormalizeFilterTree(deep, new Set(["BRANCH"]), { maxDepth: 2, maxNodes: 50 })).toThrow(
      /maximum depth/i
    );

    expect(() =>
      validateAndNormalizeFilterTree(
        {
          type: "group",
          logic: "AND",
          children: [{ type: "condition", fieldKey: "HIDDEN_SSN", operator: "EQ", value: "123" }],
        },
        new Set(["BRANCH"])
      )
    ).toThrow(/Unauthorized or unknown filter field/i);
  });

  it("requires catalog, validates full VisualDefinition with Zod, trusts catalog column types, and validates unbound params", () => {
    const catalog: ApprovedDataSourceCatalog = new Map([
      [
        "ds-1",
        {
          sourceId: "ds-1",
          oracleOwner: "RPTAPP",
          oracleName: "V_ORDERS",
          columns: new Map([
            ["ORDER_ID", "NUMBER"],
            ["CUST_NAME", "TEXT"],
          ]),
        },
      ],
    ]);

    const def: VisualDefinition = {
      baseTable: { sourceId: "ds-1", oracleOwner: "RPTAPP", oracleName: "V_ORDERS", alias: "T0" },
      joins: [],
      columns: [
        {
          tableAlias: "T0",
          columnName: "ORDER_ID",
          columnKey: "ORDER_ID",
          displayLabel: "Order ID",
          // Client claims TEXT, catalog knows NUMBER
          dataxDataType: "TEXT",
        },
      ],
      filterFields: [],
      baseFilters: [],
      parameters: [
        {
          paramName: "dz_b0",
          displayLabel: "Injected",
          dataxDataType: "TEXT",
          isRequired: false,
          defaultValue: null,
        },
      ],
      defaultSorts: [],
    };

    // Missing catalog throws in validateJoins and buildVisualQuery
    expect(() => validateJoins(def, undefined as unknown as ApprovedDataSourceCatalog)).toThrow(/catalog is required/i);
    expect(() => buildVisualQuery(def, undefined as unknown as ApprovedDataSourceCatalog)).toThrow(/catalog is required/i);

    // Reserved unbound param name rejected even when tableAlias/columnName are omitted
    expect(() => buildVisualQuery(def, catalog)).toThrow(/reserved prefix/i);

    // Incompatible operator against server-trusted NUMBER column rejected
    const badOpDef: VisualDefinition = {
      ...def,
      parameters: [],
      filterFields: [
        {
          fieldKey: "ORDER_ID",
          tableAlias: "T0",
          columnName: "ORDER_ID",
          displayLabel: "Order ID",
          dataxDataType: "TEXT",
          allowedOperators: ["STARTS_WITH"],
        },
      ],
    };
    expect(() => buildVisualQuery(badOpDef, catalog)).toThrow(/incompatible with NUMBER/i);

    // Server-trusted type overrides client type cleanly when operators match
    const validRes = buildVisualQuery(
      {
        ...def,
        parameters: [],
        filterFields: [
          {
            fieldKey: "ORDER_ID",
            tableAlias: "T0",
            columnName: "ORDER_ID",
            displayLabel: "Order ID",
            dataxDataType: "TEXT",
            allowedOperators: ["EQ", "GT"],
          },
        ],
      },
      catalog
    );
    expect(validRes.columns[0]?.dataxDataType).toBe("NUMBER");
    expect(validRes.filterFields[0]?.dataxDataType).toBe("NUMBER");
  });

  it("documents DZ_RPT_READER sandbox user in setup_guide.md", () => {
    const guide = fs.readFileSync(path.join(process.cwd(), "setup_guide.md"), "utf8");
    expect(guide).toContain("DZ_RPT_READER");
    expect(guide).toContain("ORACLE_REPORT_USER");
  });
});
