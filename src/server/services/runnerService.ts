import type oracledb from "oracledb";
import { newUuidRaw, uuidToRaw } from "../db/raw.js";
import { beginReadOnlyTransaction, endReadOnlyTransaction, markConnectionDirty } from "../db/pool.js";
import { getEnv } from "../config/env.js";
import { prepareLargeMultiValueGtts, truncateSessionGttsOrDestroy } from "../db/gtt.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";
import { registerInFlight, unregisterInFlight } from "./executionTracker.js";
import { acquireUserSlot, ConcurrencySemaphore, releaseUserSlot } from "./semaphore.js";
import { safeErrorMessage } from "../db/errorMapper.js";
import { extractVisualBaseFilterBinds } from "../domain/visual/queryBuilder.js";

let globalExecutionSemaphore: ConcurrencySemaphore | null = null;
function getGlobalExecutionSemaphore(): ConcurrencySemaphore {
  if (!globalExecutionSemaphore) {
    globalExecutionSemaphore = new ConcurrencySemaphore(getEnv().MAX_CONCURRENT_EXECUTIONS, 5000);
  }
  return globalExecutionSemaphore;
}
import { parseMultiValueItems } from "../domain/compiler/compiler.js";
import {
  compileQuery,
  type AuthorizationContext,
  type CompilerColumnMeta,
  type CompilerFilterFieldMeta,
  type SortSpec,
} from "../domain/compiler/compiler.js";
import { validateAndNormalizeFilterTree, type FilterGroup } from "../domain/filters/filterTree.js";
import type { OperatorCode } from "../domain/operators/catalogue.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";
import {
  parseAllowedExports,
  parseAllowedVisualizations,
  type ExportFormat,
  type VisualizationType,
} from "../domain/reports/reportCapabilities.js";

/** User-facing DTO: never contains sqlText or sourceExpression */
export interface UserReportDefinition {
  reportId: string;
  reportCode: string;
  reportName: string;
  description: string | null;
  versionId: string;
  versionNumber: number;
  allowedExports: ExportFormat[];
  allowedVisualizations: VisualizationType[];
  columns: Array<{
    columnKey: string;
    displayLabel: string;
    dataxDataType: DataxDataType;
    isSelectable: boolean;
    isDefaultOutput: boolean;
    isSortable: boolean;
  }>;
  filterFields: Array<{
    fieldKey: string;
    displayLabel: string;
    dataxDataType: DataxDataType;
    operators: OperatorCode[];
  }>;
  parameters: Array<{
    paramName: string;
    displayLabel: string;
    dataxDataType: DataxDataType;
    isRequired: boolean;
    isMultiValue: boolean;
    defaultValue: string | null;
    uiControl: string;
  }>;
}

interface LoadedVersion {
  reportId: string;
  reportCode: string;
  reportName: string;
  description: string | null;
  versionId: string;
  versionNumber: number;
  allowedExports: ExportFormat[];
  allowedVisualizations: VisualizationType[];
  sqlText: string;
  sqlMode: "WRAP" | "PLACEHOLDER";
  visualBaseBinds: Record<string, unknown>;
  sensitiveParamNames: string[];
  columns: CompilerColumnMeta[];
  filterFields: CompilerFilterFieldMeta[];
  parameters: UserReportDefinition["parameters"];
}

async function loadPublishedVersion(
  conn: oracledb.Connection,
  reportId: string,
  userId: string,
  roleIds: string[],
  isAdmin: boolean,
  requiredGrant: "canRun" | "canExport"
): Promise<LoadedVersion> {
  const rRaw = uuidToRaw(reportId);
  const rptRes = await conn.execute<{
    REPORT_CODE: string;
    REPORT_NAME: string;
    DESCRIPTION: string | null;
    ALLOWED_EXPORTS: string | null;
    ALLOWED_VISUALIZATIONS: string | null;
    VERSION_ID: Buffer | null;
    VERSION_NUMBER: number | null;
    STATUS: string | null;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    SQL_TEXT: string | null;
    VISUAL_DEFINITION_JSON?: string | null;
  }>(
    `SELECT r.REPORT_CODE, r.REPORT_NAME, r.DESCRIPTION,
            r.ALLOWED_EXPORTS, r.ALLOWED_VISUALIZATIONS,
            rv.VERSION_ID, rv.VERSION_NUMBER, rv.STATUS, rv.SQL_MODE, rv.SQL_TEXT, rv.VISUAL_DEFINITION_JSON
     FROM DZ_REPORTS r
     JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = r.CURRENT_VERSION_ID
     WHERE r.REPORT_ID = :1 AND r.IS_ARCHIVED = 'N'`,
    [rRaw]
  );

  const row = rptRes.rows?.[0];
  if (!row || !row.VERSION_ID || row.STATUS !== "PUBLISHED") {
    throw notFoundError("Published report not found");
  }
  if (!row.SQL_TEXT) {
    throw validationError("Report SQL is not defined");
  }

  const colRes = await conn.execute<{
    COLUMN_KEY: string;
    RESULT_ALIAS: string;
    DISPLAY_LABEL: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_SELECTABLE: string;
    IS_DEFAULT_OUTPUT: string;
    IS_SORTABLE: string;
    IS_SENSITIVE: string;
  }>(`SELECT * FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [row.VERSION_ID]);

  const rawCols = (colRes.rows ?? [])
    .filter((c) => isAdmin || c.IS_SENSITIVE !== "Y")
    .map((c) => ({
      columnKey: c.COLUMN_KEY,
      resultAlias: c.RESULT_ALIAS,
      displayLabel: c.DISPLAY_LABEL,
      dataxDataType: c.DATAX_DATA_TYPE,
      isSelectable: c.IS_SELECTABLE === "Y",
      isDefaultOutput: c.IS_DEFAULT_OUTPUT === "Y",
      isSortable: c.IS_SORTABLE === "Y",
    }));

  const effectiveRoleIds = isAdmin ? [] : roleIds.length > 0 ? roleIds : await getUserEffectiveRoleIds(conn, userId);
  const allowedCols = await authorizeReportAccess(
    conn,
    { reportId, userId, roleIds: effectiveRoleIds, isAdmin, requiredGrant },
    rawCols
  );

  const allowedColKeys = new Set(allowedCols.map((c) => c.columnKey.toUpperCase()));
  const restrictedColKeys = new Set(
    (colRes.rows ?? [])
      .filter((c) => !allowedColKeys.has(c.COLUMN_KEY.toUpperCase()))
      .map((c) => c.COLUMN_KEY.toUpperCase())
  );

  const ffRes = await conn.execute<{
    FILTER_FIELD_ID: Buffer;
    FIELD_KEY: string;
    SOURCE_COLUMN_KEY?: string | null;
    IS_SENSITIVE?: string | null;
    DISPLAY_LABEL: string;
    EXPRESSION: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_CASE_INSENSITIVE: string;
    IS_LARGE_INPUT_ENABLED: string;
  }>(`SELECT * FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [row.VERSION_ID]);

  const filterFields: CompilerFilterFieldMeta[] = [];
  for (const ff of ffRes.rows ?? []) {
    if (!isAdmin && ff.IS_SENSITIVE === "Y") continue;
    const sourceCol = (ff.SOURCE_COLUMN_KEY ?? ff.FIELD_KEY).toUpperCase();
    if (!isAdmin && restrictedColKeys.has(sourceCol)) continue;

    const opRes = await conn.execute<{ OPERATOR_CODE: OperatorCode }>(
      `SELECT OPERATOR_CODE FROM DZ_REPORT_FILTER_OPERATORS WHERE FILTER_FIELD_ID = :1`,
      [ff.FILTER_FIELD_ID]
    );
    filterFields.push({
      fieldKey: ff.FIELD_KEY,
      expression: ff.EXPRESSION,
      dataxDataType: ff.DATAX_DATA_TYPE,
      isCaseInsensitive: ff.IS_CASE_INSENSITIVE === "Y",
      isLargeInputEnabled: ff.IS_LARGE_INPUT_ENABLED === "Y",
      allowedOperators: (opRes.rows ?? []).map((o) => o.OPERATOR_CODE),
    });
  }

  const paramRes = await conn.execute<{
    PARAM_NAME: string;
    DISPLAY_LABEL: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_REQUIRED: string;
    IS_MULTI_VALUE: string;
    IS_SENSITIVE?: string | null;
    DEFAULT_VALUE: string | null;
    UI_CONTROL: string;
  }>(`SELECT * FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [row.VERSION_ID]);

  const sensitiveParamNames: string[] = [];
  const parameters = (paramRes.rows ?? []).map((p) => {
    const isSensitive = p.IS_SENSITIVE === "Y";
    if (isSensitive) sensitiveParamNames.push(p.PARAM_NAME);
    return {
      paramName: p.PARAM_NAME,
      displayLabel: p.DISPLAY_LABEL,
      dataxDataType: p.DATAX_DATA_TYPE,
      isRequired: p.IS_REQUIRED === "Y",
      isMultiValue: p.IS_MULTI_VALUE === "Y",
      // Never expose sensitive default values to non-admins in runner HTML
      defaultValue: isSensitive && !isAdmin ? null : p.DEFAULT_VALUE,
      uiControl: p.UI_CONTROL,
    };
  });

  return {
    reportId,
    reportCode: row.REPORT_CODE,
    reportName: row.REPORT_NAME,
    description: row.DESCRIPTION,
    versionId: row.VERSION_ID.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"),
    versionNumber: row.VERSION_NUMBER ?? 1,
    allowedExports: parseAllowedExports(row.ALLOWED_EXPORTS),
    allowedVisualizations: parseAllowedVisualizations(row.ALLOWED_VISUALIZATIONS),
    sqlText: row.SQL_TEXT,
    sqlMode: row.SQL_MODE ?? "WRAP",
    visualBaseBinds: extractVisualBaseFilterBinds(row.VISUAL_DEFINITION_JSON),
    sensitiveParamNames,
    columns: allowedCols,
    filterFields,
    parameters,
  };
}

export async function getUserReportDefinition(
  conn: oracledb.Connection,
  reportId: string,
  userId: string,
  roleIds: string[],
  isAdmin: boolean
): Promise<UserReportDefinition> {
  const loaded = await loadPublishedVersion(conn, reportId, userId, roleIds, isAdmin, "canRun");
  return {
    reportId: loaded.reportId,
    reportCode: loaded.reportCode,
    reportName: loaded.reportName,
    description: loaded.description,
    versionId: loaded.versionId,
    versionNumber: loaded.versionNumber,
    allowedExports: loaded.allowedExports,
    allowedVisualizations: loaded.allowedVisualizations,
    columns: loaded.columns.map((c) => ({
      columnKey: c.columnKey,
      displayLabel: c.displayLabel ?? c.columnKey,
      dataxDataType: c.dataxDataType,
      isSelectable: c.isSelectable,
      isDefaultOutput: c.isDefaultOutput,
      isSortable: c.isSortable,
    })),
    filterFields: loaded.filterFields.map((f) => ({
      fieldKey: f.fieldKey,
      displayLabel: f.fieldKey,
      dataxDataType: f.dataxDataType,
      operators: f.allowedOperators,
    })),
    parameters: loaded.parameters,
  };
}

export interface ExecuteUserReportInput {
  reportId: string;
  userId: string;
  roleIds: string[];
  isAdmin: boolean;
  selectedColumns?: string[];
  filterTree?: FilterGroup | null;
  sorts?: SortSpec[];
  parameters?: Record<string, unknown>;
  page: number;
  pageSize: number;
}

export interface RuntimeParamDef {
  paramName: string;
  dataxDataType: DataxDataType;
  isRequired: boolean;
  isMultiValue: boolean;
  defaultValue: string | null;
}

function isScalarBindValue(v: unknown): v is string | number | boolean | Date {
  return (
    typeof v === "string" ||
    typeof v === "number" ||
    typeof v === "boolean" ||
    v instanceof Date
  );
}

/**
 * Intersect runtime parameters strictly against declared report parameters,
 * rejecting unknown keys, nested bind objects, missing required values, and invalid numbers.
 */
export function validateAndBuildRuntimeParameters(
  rawParams: unknown,
  paramDefs: readonly RuntimeParamDef[]
): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (rawParams !== undefined && rawParams !== null) {
    if (typeof rawParams !== "object" || Array.isArray(rawParams)) {
      throw validationError("Parameters payload must be a key-value map.");
    }
  }

  const inputMap = (rawParams && typeof rawParams === "object" ? rawParams : {}) as Record<string, unknown>;
  const declaredByUpper = new Map<string, RuntimeParamDef>();
  for (const def of paramDefs) {
    declaredByUpper.set(def.paramName.toUpperCase(), def);
  }

  for (const key of Object.keys(inputMap)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype" || !declaredByUpper.has(key.toUpperCase())) {
      throw validationError(`Unknown or undeclared report parameter: ${key}`);
    }
  }

  for (const def of paramDefs) {
    const rawVal =
      Object.prototype.hasOwnProperty.call(inputMap, def.paramName)
        ? inputMap[def.paramName]
        : Object.entries(inputMap).find(([k]) => k.toUpperCase() === def.paramName.toUpperCase())?.[1];

    const effective =
      rawVal === undefined || rawVal === null || rawVal === ""
        ? def.defaultValue
        : rawVal;

    if (effective === undefined || effective === null || effective === "") {
      if (def.isRequired) {
        throw validationError(`Required parameter "${def.paramName}" is missing.`);
      }
      out[def.paramName] = null;
      continue;
    }

    if (def.isMultiValue) {
      if (typeof effective === "object" && !Array.isArray(effective)) {
        throw validationError(`Invalid object value for parameter "${def.paramName}".`);
      }
      const items = parseMultiValueItems(effective);
      if (def.isRequired && items.length === 0) {
        throw validationError(`Required parameter "${def.paramName}" must contain at least one value.`);
      }
      const coerced: unknown[] = [];
      for (const item of items) {
        if (!isScalarBindValue(item)) {
          throw validationError(`Invalid value inside multi-value parameter "${def.paramName}".`);
        }
        if (def.dataxDataType === "NUMBER") {
          const n = Number(item);
          if (!Number.isFinite(n)) {
            throw validationError(`Parameter "${def.paramName}" requires numeric values.`);
          }
          coerced.push(n);
        } else {
          coerced.push(item);
        }
      }
      out[def.paramName] = coerced;
    } else {
      if (Array.isArray(effective) || !isScalarBindValue(effective)) {
        throw validationError(`Parameter "${def.paramName}" must be a scalar value.`);
      }
      if (def.dataxDataType === "NUMBER") {
        const n = Number(effective);
        if (!Number.isFinite(n)) {
          throw validationError(`Parameter "${def.paramName}" must be a valid number.`);
        }
        out[def.paramName] = n;
      } else {
        out[def.paramName] = effective;
      }
    }
  }

  return out;
}

export interface PreparedUserReportExecution {
  loaded: LoadedVersion;
  authz: AuthorizationContext;
  executionId: string;
  execRaw: Buffer;
  filterTree: FilterGroup | null;
  validatedParameters: Record<string, unknown>;
  input: ExecuteUserReportInput;
}

export async function prepareUserReportExecution(
  conn: oracledb.Connection,
  input: ExecuteUserReportInput
): Promise<PreparedUserReportExecution> {
  const env = getEnv();
  const loaded = await loadPublishedVersion(conn, input.reportId, input.userId, input.roleIds, input.isAdmin, "canRun");
  const authz: AuthorizationContext = {
    permittedColumns: new Map(loaded.columns.map((c) => [c.columnKey, c])),
    permittedFilterFields: new Map(loaded.filterFields.map((f) => [f.fieldKey, f])),
  };
  const allowedFieldKeys = new Set(loaded.filterFields.map((f) => f.fieldKey));
  const filterTree = validateAndNormalizeFilterTree(input.filterTree ?? null, allowedFieldKeys, {
    maxDepth: env.MAX_FILTER_DEPTH,
    maxNodes: env.MAX_FILTER_NODES,
  });
  const validatedParameters = validateAndBuildRuntimeParameters(input.parameters, loaded.parameters);
  const { uuid: executionId, raw: execRaw } = newUuidRaw();
  return { loaded, authz, executionId, execRaw, filterTree, validatedParameters, input };
}

export async function executePreparedUserReport(
  conn: oracledb.Connection,
  prepared: PreparedUserReportExecution
) {
  const env = getEnv();
  const { loaded, authz, executionId, filterTree, validatedParameters, input } = prepared;
  const globalSem = getGlobalExecutionSemaphore();
  await globalSem.acquire();
  let userSlotHeld = false;
  let hasAttemptedGtt = false;
  const start = Date.now();
  const timeoutMs = env.QUERY_TIMEOUT_SEC * 1000;
  const session = {
    executionId,
    userId: input.userId,
    conn,
    deadlineMs: start + timeoutMs,
    cancelled: false,
    timedOut: false,
    broken: false,
  };
  let breakTimer: ReturnType<typeof setTimeout> | null = null;
  let registered = false;

  try {
    acquireUserSlot(input.userId, env.MAX_CONCURRENT_EXECUTIONS_PER_USER);
    userSlotHeld = true;

    hasAttemptedGtt = loaded.parameters.some((p) => p.isMultiValue);
    const gttParams = await prepareLargeMultiValueGtts(
      conn,
      executionId,
      validatedParameters,
      loaded.parameters
    );
    const declaredParameters = new Set(loaded.parameters.map((p) => p.paramName.toUpperCase()));

    const compiled = compileQuery({
      adminSql: loaded.sqlText,
      filterMode: loaded.sqlMode,
      authz,
      selectedColumns: input.selectedColumns,
      filterTree,
      sorts: input.sorts,
      adminBinds: validatedParameters,
      reservedBaseBinds: loaded.visualBaseBinds,
      declaredParameters,
      multiValueParams: loaded.parameters.filter((p) => p.isMultiValue).map((p) => p.paramName),
      gttParams,
      executionId,
      page: input.page,
      pageSize: input.pageSize,
    });

    await beginReadOnlyTransaction(conn);
    conn.callTimeout = timeoutMs;
    registerInFlight(session);
    registered = true;
    breakTimer = setTimeout(() => {
      session.timedOut = true;
      session.broken = true;
      conn.break().catch(() => {});
    }, timeoutMs);
    breakTimer.unref();

    let res: oracledb.Result<unknown>;
    try {
      res = await conn.execute(compiled.sql, compiled.bindParams as unknown as oracledb.BindParameters);
    } catch (err) {
      const elapsedMs = Date.now() - start;
      Object.assign(err as object, { __dzSqlHash: compiled.sqlHash, __dzElapsedMs: elapsedMs });
      throw err;
    }
    const elapsedMs = Date.now() - start;

    const allRows = (res.rows ?? []) as Record<string, unknown>[];
    const hasMore = allRows.length > input.pageSize;
    const pageRows = hasMore ? allRows.slice(0, input.pageSize) : allRows;

    // Second-layer Node projection (never expose unrequested columns)
    const projectedRows = pageRows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const col of compiled.projectedColumns) {
        out[col.columnKey] = row[col.resultAlias] ?? null;
      }
      return out;
    });

    const loadedColsMap = new Map(loaded.columns.map((c) => [c.columnKey, c]));
    return {
      compiled,
      reportCode: loaded.reportCode,
      reportName: loaded.reportName,
      columns: compiled.projectedColumns.map((c) => ({
        columnKey: c.columnKey,
        displayLabel: (loadedColsMap.get(c.columnKey) as { displayLabel?: string } | undefined)?.displayLabel ?? c.columnKey,
        dataxDataType: c.dataxDataType,
      })),
      rows: projectedRows,
      hasMore,
      page: input.page,
      pageSize: input.pageSize,
      elapsedMs,
      allowedVisualizations: loaded.allowedVisualizations,
    };
  } finally {
    if (breakTimer) clearTimeout(breakTimer);
    if (registered) unregisterInFlight(executionId);
    if (session.broken || session.timedOut || session.cancelled) {
      markConnectionDirty(conn);
    } else {
      await endReadOnlyTransaction(conn);
      if (hasAttemptedGtt) {
        await truncateSessionGttsOrDestroy(conn, executionId, markConnectionDirty);
      }
    }
    if (userSlotHeld) releaseUserSlot(input.userId);
    globalSem.release();
  }
}

export async function recordUserReportExecutionOutcome(
  conn: oracledb.Connection,
  prepared: PreparedUserReportExecution,
  outcome:
    | { ok: true; rowCount: number; elapsedMs: number; hasMore: boolean; sqlHash: string }
    | { ok: false; elapsedMs: number; sqlHash?: string; errorMessage: string }
): Promise<void> {
  try {
    if (outcome.ok) {
      await conn.execute(
        `INSERT INTO DZ_REPORT_EXECUTIONS
         (EXECUTION_ID, REPORT_ID, VERSION_ID, EXECUTED_BY, STATUS, ROW_COUNT, ELAPSED_MS, IS_TRUNCATED, SQL_HASH, FINISHED_AT)
         VALUES (:1, :2, :3, :4, 'SUCCESS', :5, :6, :7, :8, SYSTIMESTAMP)`,
        [
          prepared.execRaw,
          uuidToRaw(prepared.loaded.reportId),
          uuidToRaw(prepared.loaded.versionId),
          uuidToRaw(prepared.input.userId),
          outcome.rowCount,
          outcome.elapsedMs,
          outcome.hasMore ? "Y" : "N",
          outcome.sqlHash,
        ]
      );
    } else {
      await conn.execute(
        `INSERT INTO DZ_REPORT_EXECUTIONS
         (EXECUTION_ID, REPORT_ID, VERSION_ID, EXECUTED_BY, STATUS, ELAPSED_MS, SQL_HASH, ERROR_CATEGORY, ERROR_MESSAGE, FINISHED_AT)
         VALUES (:1, :2, :3, :4, 'ERROR', :5, :6, 'EXECUTION', :7, SYSTIMESTAMP)`,
        [
          prepared.execRaw,
          uuidToRaw(prepared.loaded.reportId),
          uuidToRaw(prepared.loaded.versionId),
          uuidToRaw(prepared.input.userId),
          outcome.elapsedMs,
          outcome.sqlHash ?? null,
          outcome.errorMessage.slice(0, 1000),
        ]
      );
    }
    await conn.commit();
  } catch {
    // Best-effort execution history logging
  }
}

export async function executeUserReport(
  conn: oracledb.Connection,
  input: ExecuteUserReportInput
) {
  const prepared = await prepareUserReportExecution(conn, input);
  let res: Awaited<ReturnType<typeof executePreparedUserReport>>;
  try {
    res = await executePreparedUserReport(conn, prepared);
  } catch (err) {
    const e = err as Error & { __dzSqlHash?: string; __dzElapsedMs?: number };
    await recordUserReportExecutionOutcome(conn, prepared, {
      ok: false,
      elapsedMs: e.__dzElapsedMs ?? 0,
      sqlHash: e.__dzSqlHash,
      errorMessage: safeErrorMessage(err, true),
    });
    throw err;
  }

  await recordUserReportExecutionOutcome(conn, prepared, {
    ok: true,
    rowCount: res.rows.length,
    elapsedMs: res.elapsedMs,
    hasMore: res.hasMore,
    sqlHash: res.compiled.sqlHash,
  });

  return {
    reportCode: res.reportCode,
    reportName: res.reportName,
    columns: res.columns,
    rows: res.rows,
    hasMore: res.hasMore,
    page: res.page,
    pageSize: res.pageSize,
    elapsedMs: res.elapsedMs,
    allowedVisualizations: res.allowedVisualizations,
  };
}
