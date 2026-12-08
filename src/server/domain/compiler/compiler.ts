import crypto from "node:crypto";
import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import { OPERATOR_CATALOGUE, escapeLikeWildcards, type OperatorCode } from "../operators/catalogue.js";
import { validateTreeLimits, type FilterGroup, type FilterNode } from "../filters/filterTree.js";
import { BindCollector, quoteIdentifier } from "./binds.js";
import { validationError } from "../errors/AppError.js";

export interface CompilerColumnMeta {
  columnKey: string;
  resultAlias: string;
  displayLabel?: string;
  isSelectable: boolean;
  isDefaultOutput: boolean;
  isSortable: boolean;
  dataxDataType: DataxDataType;
}

export interface CompilerFilterFieldMeta {
  fieldKey: string;
  expression: string;
  dataxDataType: DataxDataType;
  isCaseInsensitive: boolean;
  isLargeInputEnabled: boolean;
  allowedOperators: OperatorCode[];
}

export interface AuthorizationContext {
  permittedColumns: Map<string, CompilerColumnMeta>;
  permittedFilterFields: Map<string, CompilerFilterFieldMeta>;
}

export interface SortSpec {
  columnKey: string;
  direction: "ASC" | "DESC";
}

export interface GttParamRef {
  table: "DZ_TMP_TEXT" | "DZ_TMP_NUMBER";
  executionId: string;
  setRef: string;
}

export interface CompileInput {
  adminSql: string;
  filterMode: "WRAP" | "PLACEHOLDER";
  authz: AuthorizationContext;
  selectedColumns?: string[];
  filterTree?: FilterGroup | null;
  sorts?: SortSpec[];
  adminBinds?: Record<string, unknown>;
  multiValueParams?: string[];
  gttParams?: Record<string, GttParamRef>;
  page: number;
  pageSize: number;
  isExport?: boolean;
}

export interface CompiledQuery {
  sql: string;
  countSql: string;
  bindParams: Record<string, unknown>;
  projectedColumns: CompilerColumnMeta[];
  sqlHash: string;
}

function compileCondition(
  cond: Extract<FilterNode, { type: "condition" }>,
  field: CompilerFilterFieldMeta,
  binds: BindCollector
): string {
  if (!field.allowedOperators.includes(cond.operator)) {
    throw validationError(`Operator ${cond.operator} is not allowed for field ${cond.fieldKey}`);
  }
  const opDef = OPERATOR_CATALOGUE[cond.operator];
  if (!opDef.legalTypes.includes(field.dataxDataType)) {
    throw validationError(`Operator ${cond.operator} is incompatible with type ${field.dataxDataType}`);
  }

  const expr =
    field.isCaseInsensitive && field.dataxDataType === "TEXT"
      ? `UPPER(${field.expression})`
      : field.expression;

  const norm = (v: unknown) =>
    field.isCaseInsensitive && field.dataxDataType === "TEXT" && typeof v === "string"
      ? v.toUpperCase()
      : v;

  switch (cond.operator) {
    case "IS_NULL":
      return `${expr} IS NULL`;
    case "IS_NOT_NULL":
      return `${expr} IS NOT NULL`;
    case "EQ":
      return `${expr} = :${binds.add(norm(cond.value))}`;
    case "NEQ":
      return `${expr} != :${binds.add(norm(cond.value))}`;
    case "GT":
      return `${expr} > :${binds.add(cond.value)}`;
    case "GTE":
      return `${expr} >= :${binds.add(cond.value)}`;
    case "LT":
      return `${expr} < :${binds.add(cond.value)}`;
    case "LTE":
      return `${expr} <= :${binds.add(cond.value)}`;
    case "BETWEEN": {
      const base = binds.addBetween(cond.value, cond.value2);
      return `${expr} BETWEEN :${base}_lo AND :${base}_hi`;
    }
    case "LIKE": {
      const b = binds.add(`%${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} LIKE :${b} ESCAPE '\\'`;
    }
    case "NOT_LIKE": {
      const b = binds.add(`%${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} NOT LIKE :${b} ESCAPE '\\'`;
    }
    case "STARTS_WITH": {
      const b = binds.add(`${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} LIKE :${b} ESCAPE '\\'`;
    }
    case "ENDS_WITH": {
      const b = binds.add(`%${escapeLikeWildcards(String(norm(cond.value) ?? ""))}`);
      return `${expr} LIKE :${b} ESCAPE '\\'`;
    }
    case "IN":
    case "NOT_IN": {
      const rawItems = Array.isArray(cond.value)
        ? cond.value
        : typeof cond.value === "string"
          ? cond.value
              .split(/[\r\n,]+/)
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : [cond.value];
      const arr = rawItems.filter((v) => v !== undefined && v !== null && String(v).trim() !== "");
      if (arr.length === 0 || arr.length > 1000) {
        throw validationError(`List size for ${cond.operator} must be 1..1000`);
      }
      const names = arr.map((item) => `:${binds.add(norm(item))}`);
      return `${expr} ${cond.operator === "IN" ? "IN" : "NOT IN"} (${names.join(", ")})`;
    }
    case "LARGE_LIST": {
      if (!field.isLargeInputEnabled) {
        throw validationError(`Large list not enabled on ${cond.fieldKey}`);
      }
      const b = binds.add(String(cond.value ?? ""));
      return `${expr} IN (SELECT VAL FROM DZ_TMP_TEXT WHERE SET_REF = :${b})`;
    }
  }
}

function compileGroup(group: FilterGroup, authz: AuthorizationContext, binds: BindCollector): string {
  const parts: string[] = [];
  for (const child of group.children) {
    if (child.type === "condition") {
      const field = authz.permittedFilterFields.get(child.fieldKey);
      if (!field) throw validationError(`Unknown or unauthorized filter field: ${child.fieldKey}`);
      parts.push(compileCondition(child, field, binds));
    } else {
      const sub = compileGroup(child, authz, binds);
      if (sub) parts.push(`(${sub})`);
    }
  }
  return parts.join(` ${group.logic} `);
}

export function extractSqlPlaceholders(sql: string): Set<string> {
  const stripped = sql.replace(/'(?:''|[^'])*'/g, "''");
  const matches = stripped.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g);
  const names = new Set<string>();
  for (const m of matches) {
    names.add(m[1]!);
  }
  return names;
}

/**
 * Final literal-assertion backstop: verify every bind placeholder in SQL exists in bindParams.
 */
export function assertAllPlaceholdersBound(sql: string, bindParams: Record<string, unknown>): void {
  for (const name of extractSqlPlaceholders(sql)) {
    if (!(name in bindParams)) {
      throw new Error(`COMPILER_ASSERTION_FAILED: Unbound placeholder :${name}`);
    }
  }
}

export function parseMultiValueItems(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    return v
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }
  return v != null ? [v] : [];
}

export function compileQuery(input: CompileInput): CompiledQuery {
  const {
    authz,
    filterMode,
    selectedColumns,
    filterTree,
    sorts = [],
    adminBinds = {},
    multiValueParams = [],
    gttParams = {},
    page,
    pageSize,
  } = input;
  let adminSql = input.adminSql;

  // 1. Projection from metadata only
  let projected: CompilerColumnMeta[];
  if (selectedColumns && selectedColumns.length > 0) {
    projected = selectedColumns.map((key) => {
      const col = authz.permittedColumns.get(key);
      if (!col || !col.isSelectable) {
        throw validationError(`Unknown or unauthorized column: ${key}`);
      }
      return col;
    });
  } else {
    projected = [...authz.permittedColumns.values()].filter((c) => c.isDefaultOutput);
    if (projected.length === 0) projected = [...authz.permittedColumns.values()];
  }
  if (projected.length === 0) throw validationError("No output columns permitted.");

  const selectList = projected.map((c) => quoteIdentifier(c.resultAlias)).join(", ");

  // 2. Filters & Multi-Value Parameter Expansion
  const binds = new BindCollector();
  const mvSet = new Set(multiValueParams);
  for (const [k, v] of Object.entries(adminBinds)) {
    if (mvSet.has(k)) {
      const gtt = gttParams[k];
      if (gtt) {
        const bExec = `${k}_gtt_exec`;
        const bRef = `${k}_gtt_ref`;
        binds.binds[bExec] = gtt.executionId;
        binds.binds[bRef] = gtt.setRef;
        const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`:${escaped}\\b`, "g");
        adminSql = adminSql.replace(
          re,
          `SELECT VAL FROM ${gtt.table} WHERE EXECUTION_ID = :${bExec} AND SET_REF = :${bRef}`
        );
        continue;
      }

      const items = parseMultiValueItems(v);
      if (items.length === 0 || items.length > 1000) {
        throw validationError(`Multi-value parameter "${k}" must contain 1..1000 values.`);
      }
      const placeholders: string[] = [];
      items.forEach((item, idx) => {
        const bName = `${k}_mv${idx}`;
        binds.binds[bName] = item;
        placeholders.push(`:${bName}`);
      });
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`:${escaped}\\b`, "g");
      adminSql = adminSql.replace(re, placeholders.join(", "));
    } else {
      binds.binds[k] = v;
    }
  }

  let whereClause = "";
  if (filterTree) {
    validateTreeLimits(filterTree);
    const compiledFilter = compileGroup(filterTree, authz, binds);
    if (compiledFilter) whereClause = compiledFilter;
  }

  // 3. Base query assembly
  let filteredBase: string;
  if (filterMode === "PLACEHOLDER") {
    const replacement = whereClause ? `AND (${whereClause})` : "";
    filteredBase = adminSql.replace(/\/\* DATA(?:X|ZEN)_FILTERS \*\//g, replacement);
  } else {
    filteredBase = whereClause
      ? `SELECT ${selectList} FROM (${adminSql}) "DZ_BASE" WHERE ${whereClause}`
      : `SELECT ${selectList} FROM (${adminSql}) "DZ_BASE"`;
  }

  // 4. Sort
  let orderClause = "";
  if (sorts.length > 0) {
    const sortParts = sorts.map((s) => {
      const col = authz.permittedColumns.get(s.columnKey);
      if (!col || !col.isSortable) {
        throw validationError(`Unknown or non-sortable column: ${s.columnKey}`);
      }
      const dir = s.direction === "DESC" ? "DESC NULLS LAST" : "ASC NULLS FIRST";
      return `${quoteIdentifier(col.resultAlias)} ${dir}`;
    });
    orderClause = ` ORDER BY ${sortParts.join(", ")}`;
  }

  // 5. Pagination (bound integers)
  const safePage = Math.max(1, Math.floor(page));
  const cap = input.isExport ? 1_000_000 : 500;
  const safePageSize = Math.min(cap, Math.max(1, Math.floor(pageSize)));
  const offsetBind = binds.add((safePage - 1) * safePageSize);
  const limitBind = binds.add(safePageSize + 1); // +1 to detect hasMore

  const sql = `SELECT ${selectList} FROM (${filteredBase}) "DZ_OUT"${orderClause} OFFSET :${offsetBind} ROWS FETCH NEXT :${limitBind} ROWS ONLY`;
  const countSql = `SELECT COUNT(*) AS CNT FROM (${filteredBase}) "DZ_CNT"`;

  assertAllPlaceholdersBound(sql, binds.binds);

  // Drop unused adminBinds so node-oracledb never throws NJS-098
  const used = extractSqlPlaceholders(sql);
  const filteredBinds: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(binds.binds)) {
    if (used.has(k)) {
      filteredBinds[k] = v;
    }
  }

  const sqlHash = crypto.createHash("sha256").update(sql).digest("hex");
  return { sql, countSql, bindParams: filteredBinds, projectedColumns: projected, sqlHash };
}
