import type oracledb from "oracledb";
import { newUuidRaw, uuidToRaw } from "../db/raw.js";
import { prepareLargeMultiValueGtts, truncateSessionGtts } from "../db/gtt.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";
import { registerInFlight, unregisterInFlight } from "./executionTracker.js";
import {
  compileQuery,
  type AuthorizationContext,
  type CompilerColumnMeta,
  type CompilerFilterFieldMeta,
  type SortSpec,
} from "../domain/compiler/compiler.js";
import { pruneTree, type FilterGroup } from "../domain/filters/filterTree.js";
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
  }>(
    `SELECT r.REPORT_CODE, r.REPORT_NAME, r.DESCRIPTION,
            r.ALLOWED_EXPORTS, r.ALLOWED_VISUALIZATIONS,
            rv.VERSION_ID, rv.VERSION_NUMBER, rv.STATUS, rv.SQL_MODE, rv.SQL_TEXT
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

  const effectiveRoleIds = roleIds.length > 0 ? roleIds : await getUserEffectiveRoleIds(conn, userId);
  const allowedCols = await authorizeReportAccess(
    conn,
    { reportId, userId, roleIds: effectiveRoleIds, isAdmin, requiredGrant },
    rawCols
  );

  const ffRes = await conn.execute<{
    FILTER_FIELD_ID: Buffer;
    FIELD_KEY: string;
    DISPLAY_LABEL: string;
    EXPRESSION: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_CASE_INSENSITIVE: string;
    IS_LARGE_INPUT_ENABLED: string;
  }>(`SELECT * FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [row.VERSION_ID]);

  const filterFields: CompilerFilterFieldMeta[] = [];
  for (const ff of ffRes.rows ?? []) {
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
    DEFAULT_VALUE: string | null;
    UI_CONTROL: string;
  }>(`SELECT * FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [row.VERSION_ID]);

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
    columns: allowedCols,
    filterFields,
    parameters: (paramRes.rows ?? []).map((p) => ({
      paramName: p.PARAM_NAME,
      displayLabel: p.DISPLAY_LABEL,
      dataxDataType: p.DATAX_DATA_TYPE,
      isRequired: p.IS_REQUIRED === "Y",
      isMultiValue: p.IS_MULTI_VALUE === "Y",
      defaultValue: p.DEFAULT_VALUE,
      uiControl: p.UI_CONTROL,
    })),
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

export async function executeUserReport(
  conn: oracledb.Connection,
  input: {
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
) {
  const loaded = await loadPublishedVersion(conn, input.reportId, input.userId, input.roleIds, input.isAdmin, "canRun");

  const authz: AuthorizationContext = {
    permittedColumns: new Map(loaded.columns.map((c) => [c.columnKey, c])),
    permittedFilterFields: new Map(loaded.filterFields.map((f) => [f.fieldKey, f])),
  };

  const { uuid: executionId, raw: execRaw } = newUuidRaw();
  const prunedTree = input.filterTree ? pruneTree(input.filterTree) : null;
  const gttParams = await prepareLargeMultiValueGtts(
    conn,
    executionId,
    input.parameters ?? {},
    loaded.parameters
  );
  const hasGtts = Object.keys(gttParams).length > 0;

  const compiled = compileQuery({
    adminSql: loaded.sqlText,
    filterMode: loaded.sqlMode,
    authz,
    selectedColumns: input.selectedColumns,
    filterTree: prunedTree,
    sorts: input.sorts,
    adminBinds: input.parameters ?? {},
    multiValueParams: loaded.parameters.filter((p) => p.isMultiValue).map((p) => p.paramName),
    gttParams,
    page: input.page,
    pageSize: input.pageSize,
  });

  const start = Date.now();
  registerInFlight({
    executionId,
    userId: input.userId,
    conn,
    deadlineMs: start + 120_000,
    cancelled: false,
    timedOut: false,
    broken: false,
  });

  let res: oracledb.Result<unknown>;
  try {
    res = await conn.execute(compiled.sql, compiled.bindParams as unknown as oracledb.BindParameters);
  } catch (err) {
    const elapsedMs = Date.now() - start;
    const msg = err instanceof Error ? err.message.slice(0, 1000) : "Execution failed";
    try {
      await conn.execute(
        `INSERT INTO DZ_REPORT_EXECUTIONS
         (EXECUTION_ID, REPORT_ID, VERSION_ID, EXECUTED_BY, STATUS, ELAPSED_MS, SQL_HASH, ERROR_CATEGORY, ERROR_MESSAGE, FINISHED_AT)
         VALUES (:1, :2, :3, :4, 'ERROR', :5, :6, 'EXECUTION', :7, SYSTIMESTAMP)`,
        [execRaw, uuidToRaw(loaded.reportId), uuidToRaw(loaded.versionId), uuidToRaw(input.userId), elapsedMs, compiled.sqlHash, msg]
      );
      await conn.commit();
    } catch {
      // Best-effort execution history logging
    }
    throw err;
  } finally {
    unregisterInFlight(executionId);
    if (hasGtts) {
      await truncateSessionGtts(conn, executionId).catch(() => {});
    }
  }
  const elapsedMs = Date.now() - start;

  const allRows = (res.rows ?? []) as Record<string, unknown>[];
  const hasMore = allRows.length > input.pageSize;
  const pageRows = hasMore ? allRows.slice(0, input.pageSize) : allRows;

  try {
    await conn.execute(
      `INSERT INTO DZ_REPORT_EXECUTIONS
       (EXECUTION_ID, REPORT_ID, VERSION_ID, EXECUTED_BY, STATUS, ROW_COUNT, ELAPSED_MS, IS_TRUNCATED, SQL_HASH, FINISHED_AT)
       VALUES (:1, :2, :3, :4, 'SUCCESS', :5, :6, :7, :8, SYSTIMESTAMP)`,
      [
        execRaw,
        uuidToRaw(loaded.reportId),
        uuidToRaw(loaded.versionId),
        uuidToRaw(input.userId),
        pageRows.length,
        elapsedMs,
        hasMore ? "Y" : "N",
        compiled.sqlHash,
      ]
    );
    await conn.commit();
  } catch {
    // Best-effort execution history logging
  }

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
}
