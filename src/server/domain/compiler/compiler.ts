import crypto from "node:crypto";
import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import { OPERATOR_CATALOGUE, escapeLikeWildcards, type OperatorCode } from "../operators/catalogue.js";
import { validateTreeLimits, type FilterGroup, type FilterNode } from "../filters/filterTree.js";
import { tokenizeOracleSql } from "../sqlmode/validator.js";
import { BindCollector, quoteIdentifier } from "./binds.js";
import { validationError } from "../errors/AppError.js";

const MAX_TOTAL_BINDS = 5000;

function assertScalarBindValue(value: unknown, fieldKey: string): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.length > 4000) throw validationError(`Filter value for ${fieldKey} exceeds maximum length (4000).`);
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw validationError(`Filter value for ${fieldKey} must be a finite number.`);
    return;
  }
  if (typeof value === "boolean") return;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return;
  throw validationError(`Filter value for ${fieldKey} must be a scalar value.`);
}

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
  reservedBaseBinds?: Record<string, unknown>;
  declaredParameters?: ReadonlySet<string>;
  multiValueParams?: string[];
  gttParams?: Record<string, GttParamRef>;
  executionId?: string;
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
  binds: BindCollector,
  executionId?: string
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

  if (binds.size > MAX_TOTAL_BINDS) {
    throw validationError(`Compiled query exceeds maximum bind limit (${MAX_TOTAL_BINDS}).`);
  }

  switch (cond.operator) {
    case "IS_NULL":
      return `${expr} IS NULL`;
    case "IS_NOT_NULL":
      return `${expr} IS NOT NULL`;
    case "EQ":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} = :${binds.add(norm(cond.value))}`;
    case "NEQ":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} != :${binds.add(norm(cond.value))}`;
    case "GT":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} > :${binds.add(cond.value)}`;
    case "GTE":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} >= :${binds.add(cond.value)}`;
    case "LT":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} < :${binds.add(cond.value)}`;
    case "LTE":
      assertScalarBindValue(cond.value, cond.fieldKey);
      return `${expr} <= :${binds.add(cond.value)}`;
    case "BETWEEN": {
      assertScalarBindValue(cond.value, cond.fieldKey);
      assertScalarBindValue(cond.value2, cond.fieldKey);
      const base = binds.addBetween(cond.value, cond.value2);
      return `${expr} BETWEEN :${base}_lo AND :${base}_hi`;
    }
    case "LIKE": {
      assertScalarBindValue(cond.value, cond.fieldKey);
      const b = binds.add(`%${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} LIKE :${b} ESCAPE '\\'`;
    }
    case "NOT_LIKE": {
      assertScalarBindValue(cond.value, cond.fieldKey);
      const b = binds.add(`%${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} NOT LIKE :${b} ESCAPE '\\'`;
    }
    case "STARTS_WITH": {
      assertScalarBindValue(cond.value, cond.fieldKey);
      const b = binds.add(`${escapeLikeWildcards(String(norm(cond.value) ?? ""))}%`);
      return `${expr} LIKE :${b} ESCAPE '\\'`;
    }
    case "ENDS_WITH": {
      assertScalarBindValue(cond.value, cond.fieldKey);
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
      if (binds.size + arr.length > MAX_TOTAL_BINDS) {
        throw validationError(`Compiled query exceeds maximum bind limit (${MAX_TOTAL_BINDS}).`);
      }
      const names = arr.map((item) => {
        assertScalarBindValue(item, cond.fieldKey);
        return `:${binds.add(norm(item))}`;
      });
      return `${expr} ${cond.operator === "IN" ? "IN" : "NOT IN"} (${names.join(", ")})`;
    }
    case "LARGE_LIST": {
      if (!field.isLargeInputEnabled) {
        throw validationError(`Large list not enabled on ${cond.fieldKey}`);
      }
      if (!executionId) {
        throw validationError("Execution context is required for LARGE_LIST filter.");
      }
      assertScalarBindValue(cond.value, cond.fieldKey);
      const bExec = binds.add(executionId);
      const bRef = binds.add(String(cond.value ?? ""));
      return `${expr} IN (SELECT VAL FROM DZ_TMP_TEXT WHERE EXECUTION_ID = :${bExec} AND SET_REF = :${bRef})`;
    }
  }
}

function compileGroup(
  group: FilterGroup,
  authz: AuthorizationContext,
  binds: BindCollector,
  executionId?: string
): string {
  const logic = group.logic === "OR" ? "OR" : group.logic === "AND" ? "AND" : null;
  if (!logic) {
    throw validationError(`Invalid filter logic operator: ${String(group.logic)}`);
  }
  const parts: string[] = [];
  for (const child of group.children) {
    if (child.type === "condition") {
      const field = authz.permittedFilterFields.get(child.fieldKey);
      if (!field) throw validationError(`Unknown or unauthorized filter field: ${child.fieldKey}`);
      parts.push(compileCondition(child, field, binds, executionId));
    } else {
      const sub = compileGroup(child, authz, binds, executionId);
      if (sub) parts.push(`(${sub})`);
    }
  }
  return parts.join(` ${logic} `);
}

export function extractSqlPlaceholders(sql: string): Set<string> {
  const { tokens } = tokenizeOracleSql(sql);
  const names = new Set<string>();
  for (const t of tokens) {
    if (t.kind === "BIND") {
      names.add(t.value.slice(1));
    }
  }
  return names;
}

/**
 * Replace a bind placeholder outside string literals, quoted identifiers, and comments.
 */
function replaceSqlBindToken(sql: string, bindName: string, replacement: string): string {
  const targetUpper = bindName.toUpperCase();
  const re = /q'(.)[\s\S]*?'|'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\/|"(?:""|[^"])*"|:([A-Za-z_][A-Za-z0-9_]*)/gi;
  return sql.replace(re, (match, _qDelim, capturedBind) => {
    if (capturedBind && String(capturedBind).toUpperCase() === targetUpper) {
      return replacement;
    }
    return match;
  });
}

/**
 * Replace /* DATAZEN_FILTERS *\/ or /* DATAX_FILTERS *\/ outside string literals and line comments.
 */
function replaceFilterPlaceholderToken(sql: string, replacement: string): { sql: string; found: boolean } {
  let found = false;
  const re = /'(?:''|[^'])*'|--[^\n]*|\/\* DATA(?:X|ZEN)_FILTERS \*\/|\/\*[\s\S]*?\*\//gi;
  const out = sql.replace(re, (match) => {
    if (match === "/* DATAZEN_FILTERS */" || match === "/* DATAX_FILTERS */") {
      found = true;
      return replacement;
    }
    return match;
  });
  return { sql: out, found };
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

  // 1. Projection from metadata only (deduplicated)
  let projected: CompilerColumnMeta[];
  if (selectedColumns && selectedColumns.length > 0) {
    const seen = new Set<string>();
    projected = [];
    for (const key of selectedColumns) {
      if (seen.has(key)) continue;
      seen.add(key);
      const col = authz.permittedColumns.get(key);
      if (!col || !col.isSelectable) {
        throw validationError(`Unknown or unauthorized column: ${key}`);
      }
      projected.push(col);
    }
  } else {
    projected = [...authz.permittedColumns.values()].filter((c) => c.isDefaultOutput);
    if (projected.length === 0) projected = [...authz.permittedColumns.values()];
  }
  if (projected.length === 0) throw validationError("No output columns permitted.");

  const selectList = projected.map((c) => quoteIdentifier(c.resultAlias)).join(", ");

  // 2. Filters & Multi-Value Parameter Expansion
  const binds = new BindCollector();
  if (input.reservedBaseBinds) {
    for (const [k, v] of Object.entries(input.reservedBaseBinds)) {
      if (/^dz_bf_\d+$/.test(k)) {
        binds.binds[k] = v;
      }
    }
  }
  const mvSet = new Set(multiValueParams);
  const RESERVED_ADMIN_BIND_RE = /^(dz_|dx_)|(_gtt_exec|_gtt_ref|_mv\d+)$/i;
  const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  for (const [k, v] of Object.entries(adminBinds)) {
    if (PROTO_KEYS.has(k) || RESERVED_ADMIN_BIND_RE.test(k)) {
      throw validationError(`Reserved or forbidden parameter name: ${k}`);
    }
    if (input.declaredParameters && !input.declaredParameters.has(k) && !input.declaredParameters.has(k.toUpperCase())) {
      throw validationError(`Unknown report parameter: ${k}`);
    }
    if (mvSet.has(k)) {
      const gtt = gttParams[k];
      if (gtt) {
        const bExec = `${k}_gtt_exec`;
        const bRef = `${k}_gtt_ref`;
        binds.binds[bExec] = gtt.executionId;
        binds.binds[bRef] = gtt.setRef;
        adminSql = replaceSqlBindToken(
          adminSql,
          k,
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
      adminSql = replaceSqlBindToken(adminSql, k, placeholders.join(", "));
    } else {
      binds.binds[k] = v;
    }
  }

  let whereClause = "";
  if (filterTree) {
    validateTreeLimits(filterTree);
    const compiledFilter = compileGroup(filterTree, authz, binds, input.executionId);
    if (compiledFilter) whereClause = compiledFilter;
  }

  // 3. Base query assembly
  let filteredBase: string;
  if (filterMode === "PLACEHOLDER") {
    const replacement = whereClause ? `AND (${whereClause})` : "";
    const replaced = replaceFilterPlaceholderToken(adminSql, replacement);
    if (!replaced.found) {
      throw validationError("PLACEHOLDER mode query is missing the /* DATAZEN_FILTERS */ placeholder.");
    }
    filteredBase = replaced.sql;
  } else {
    filteredBase = whereClause
      ? `SELECT * FROM (${adminSql}\n) "DZ_BASE" WHERE ${whereClause}`
      : `SELECT * FROM (${adminSql}\n) "DZ_BASE"`;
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
  const rawPage = Number.isFinite(page) ? Math.floor(page) : 1;
  const safePage = Math.max(1, rawPage);
  const cap = input.isExport ? 1_000_000 : 500;
  const rawPageSize = Number.isFinite(pageSize) ? Math.floor(pageSize) : 50;
  const safePageSize = Math.min(cap, Math.max(1, rawPageSize));
  const offsetBind = binds.add((safePage - 1) * safePageSize);
  const limitBind = binds.add(safePageSize + 1); // +1 to detect hasMore

  const sql = `SELECT ${selectList} FROM (${filteredBase}\n) "DZ_OUT"${orderClause} OFFSET :${offsetBind} ROWS FETCH NEXT :${limitBind} ROWS ONLY`;
  const countSql = `SELECT COUNT(*) AS CNT FROM (${filteredBase}\n) "DZ_CNT"`;

  assertAllPlaceholdersBound(sql, binds.binds);

  // Drop unused adminBinds so node-oracledb never throws NJS-098
  const used = extractSqlPlaceholders(sql);
  const filteredBinds: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(binds.binds)) {
    if (used.has(k)) {
      filteredBinds[k] = v;
    }
  }

  const sqlHash = crypto.createHash("sha256").update(sql).digest("hex");
  return { sql, countSql, bindParams: filteredBinds, projectedColumns: projected, sqlHash };
}
