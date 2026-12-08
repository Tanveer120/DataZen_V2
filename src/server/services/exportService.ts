import path from "node:path";
import type { Writable } from "node:stream";
import ExcelJS from "exceljs";
import oracledb from "oracledb";
import { getEnv } from "../config/env.js";
import { newUuidRaw, uuidToRaw } from "../db/raw.js";
import { prepareLargeMultiValueGtts, truncateSessionGtts } from "../db/gtt.js";
import { authzError, notFoundError, validationError } from "../domain/errors/AppError.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { parseAllowedExports } from "../domain/reports/reportCapabilities.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";
import {
  buildAuditArtifactNames,
  getAuditArtifactsDir,
  writeExecutionInputFile,
} from "./executionAuditFiles.js";
import { compileQuery, type AuthorizationContext, type CompilerColumnMeta, type CompilerFilterFieldMeta } from "../domain/compiler/compiler.js";
import { pruneTree } from "../domain/filters/filterTree.js";
import type { ExportTokenPayload } from "./downloadToken.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";
import type { OperatorCode } from "../domain/operators/catalogue.js";

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralize Excel formula injection by prefixing dangerous leading characters with `'`.
 */
export function sanitizeExcelCell(val: unknown, dataType?: DataxDataType): string | number | Date | null {
  if (val === null || val === undefined) return null;

  if (dataType === "NUMBER") {
    if (typeof val === "number") return Number.isFinite(val) ? val : null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }

  if (dataType === "DATE") {
    if (val instanceof Date) return val;
    if (typeof val === "string" || typeof val === "number") {
      const d = new Date(val);
      return Number.isFinite(d.getTime()) ? d : null;
    }
    return null;
  }

  const str = String(val);
  return FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
}

export function sanitizeExportFilename(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean || "DataZen_Export";
}

export async function prepareAndStreamExport(
  conn: oracledb.Connection,
  payload: ExportTokenPayload,
  targetStream: Writable,
  onBeforeStreamStart: (filename: string) => void
): Promise<{ rowCount: number; truncated: boolean; reportCode: string; inputFile: string; outputFile: string }> {
  const env = getEnv();
  const rRaw = uuidToRaw(payload.reportId);

  const rptRes = await conn.execute<{
    REPORT_CODE: string;
    ALLOWED_EXPORTS: string | null;
    VERSION_ID: Buffer | null;
    STATUS: string | null;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    SQL_TEXT: string | null;
  }>(
    `SELECT r.REPORT_CODE, r.ALLOWED_EXPORTS, rv.VERSION_ID, rv.STATUS, rv.SQL_MODE, rv.SQL_TEXT
     FROM DZ_REPORTS r
     JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = r.CURRENT_VERSION_ID
     WHERE r.REPORT_ID = :1 AND r.IS_ARCHIVED = 'N'`,
    [rRaw]
  );

  const rpt = rptRes.rows?.[0];
  if (!rpt || !rpt.VERSION_ID || rpt.STATUS !== "PUBLISHED") {
    throw notFoundError("Published report not found");
  }
  const format = payload.format ?? "xlsx";
  if (!parseAllowedExports(rpt.ALLOWED_EXPORTS).includes(format)) {
    throw authzError(`${format.toUpperCase()} export is not enabled for this report.`);
  }
  if (!rpt.SQL_TEXT) throw validationError("Report SQL is not defined");

  const colRes = await conn.execute<{
    COLUMN_KEY: string;
    RESULT_ALIAS: string;
    DISPLAY_LABEL: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_SELECTABLE: string;
    IS_DEFAULT_OUTPUT: string;
    IS_SORTABLE: string;
    IS_SENSITIVE: string;
  }>(`SELECT * FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`, [rpt.VERSION_ID]);

  const rawCols: CompilerColumnMeta[] = (colRes.rows ?? [])
    .filter((c) => payload.isAdmin || c.IS_SENSITIVE !== "Y")
    .map((c) => ({
      columnKey: c.COLUMN_KEY,
      resultAlias: c.RESULT_ALIAS,
      displayLabel: c.DISPLAY_LABEL,
      dataxDataType: c.DATAX_DATA_TYPE,
      isSelectable: c.IS_SELECTABLE === "Y",
      isDefaultOutput: c.IS_DEFAULT_OUTPUT === "Y",
      isSortable: c.IS_SORTABLE === "Y",
    }));

  const effectiveRoleIds = payload.isAdmin ? [] : await getUserEffectiveRoleIds(conn, payload.userId);
  const allowedCols = await authorizeReportAccess(
    conn,
    {
      reportId: payload.reportId,
      userId: payload.userId,
      roleIds: effectiveRoleIds,
      isAdmin: payload.isAdmin,
      requiredGrant: "canExport",
    },
    rawCols
  );

  const ffRes = await conn.execute<{
    FILTER_FIELD_ID: Buffer;
    FIELD_KEY: string;
    EXPRESSION: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_CASE_INSENSITIVE: string;
    IS_LARGE_INPUT_ENABLED: string;
  }>(`SELECT * FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1`, [rpt.VERSION_ID]);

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

  const authz: AuthorizationContext = {
    permittedColumns: new Map(allowedCols.map((c) => [c.columnKey, c])),
    permittedFilterFields: new Map(filterFields.map((f) => [f.fieldKey, f])),
  };

  const paramRes = await conn.execute<{ PARAM_NAME: string; IS_MULTI_VALUE: string; DATAX_DATA_TYPE: DataxDataType }>(
    `SELECT PARAM_NAME, IS_MULTI_VALUE, DATAX_DATA_TYPE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`,
    [rpt.VERSION_ID]
  );
  const paramDefs = (paramRes.rows ?? []).map((p) => ({
    paramName: p.PARAM_NAME,
    isMultiValue: p.IS_MULTI_VALUE === "Y",
    dataxDataType: p.DATAX_DATA_TYPE ?? "TEXT",
  }));
  const multiValueParams = paramDefs.filter((p) => p.isMultiValue).map((p) => p.paramName);

  const { uuid: exportExecId } = newUuidRaw();
  const gttParams = await prepareLargeMultiValueGtts(
    conn,
    exportExecId,
    payload.parameters ?? {},
    paramDefs
  );
  const hasGtts = Object.keys(gttParams).length > 0;

  const compiled = compileQuery({
    adminSql: rpt.SQL_TEXT,
    filterMode: rpt.SQL_MODE ?? "WRAP",
    authz,
    selectedColumns: payload.selectedColumns,
    filterTree: payload.filterTree ? pruneTree(payload.filterTree) : null,
    sorts: payload.sorts,
    adminBinds: payload.parameters ?? {},
    multiValueParams,
    gttParams,
    page: 1,
    pageSize: env.MAX_ROWS_EXPORT,
    isExport: true,
  });

  try {
    // Open Oracle stream BEFORE writing HTTP headers so pre-stream errors return styled HTML
    const queryStream = conn.queryStream(
      compiled.sql,
      compiled.bindParams as unknown as oracledb.BindParameters,
      { outFormat: oracledb.OUT_FORMAT_OBJECT, fetchArraySize: 1000 }
    );

  const stamp = formatDateTime(new Date()).replace(/[: ]/g, "-");
  const filename = `${sanitizeExportFilename(rpt.REPORT_CODE)}_${stamp}.${format}`;
  const artifactNames = buildAuditArtifactNames(rpt.REPORT_CODE, payload.username);

  await writeExecutionInputFile({
    filename: artifactNames.inputFile,
    reportCode: rpt.REPORT_CODE,
    reportName: rpt.REPORT_CODE,
    username: payload.username,
    executedAt: artifactNames.timestamp,
    selectedColumns: payload.selectedColumns,
    parameters: payload.parameters,
    filterTree: payload.filterTree,
  }).catch(() => {});

  const auditOutputWb = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: path.join(getAuditArtifactsDir(), path.basename(artifactNames.outputFile)),
    useSharedStrings: false,
    useStyles: true,
  });
  const auditSheet = auditOutputWb.addWorksheet("Output", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  auditSheet.columns = compiled.projectedColumns.map((c) => ({
    header: c.displayLabel ?? c.columnKey,
    key: c.columnKey,
    width: Math.max((c.displayLabel ?? c.columnKey).length + 4, 19),
    style: c.dataxDataType === "DATE" ? { numFmt: "dd-mm-yyyy hh:mm:ss" } : undefined,
  }));
  auditSheet.getRow(1).font = { bold: true };

  onBeforeStreamStart(filename);

  let rowCount = 0;
  let truncated = false;

  if (format === "csv") {
    const csvCell = (val: unknown): string => {
      const s = val == null ? "" : val instanceof Date ? formatDateTime(val) : String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };
    targetStream.write(
      `${compiled.projectedColumns.map((c) => csvCell(c.displayLabel ?? c.columnKey)).join(",")}\r\n`
    );
    for await (const rawRow of queryStream as AsyncIterable<Record<string, unknown>>) {
      if (rowCount >= env.MAX_ROWS_EXPORT) {
        truncated = true;
        break;
      }
      const auditOut: Record<string, unknown> = {};
      const line = compiled.projectedColumns
        .map((col) => {
          const cell = sanitizeExcelCell(rawRow[col.resultAlias], col.dataxDataType);
          auditOut[col.columnKey] = cell;
          return csvCell(col.dataxDataType === "DATE" || cell instanceof Date ? formatDateTime(cell) : cell);
        })
        .join(",");
      targetStream.write(`${line}\r\n`);
      auditSheet.addRow(auditOut).commit();
      rowCount++;
    }
    targetStream.end();
    await auditOutputWb.commit().catch(() => {});
    return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile };
  }

  if (format === "json") {
    targetStream.write("[\n");
    let first = true;
    for await (const rawRow of queryStream as AsyncIterable<Record<string, unknown>>) {
      if (rowCount >= env.MAX_ROWS_EXPORT) {
        truncated = true;
        break;
      }
      const out: Record<string, unknown> = {};
      const auditOut: Record<string, unknown> = {};
      for (const col of compiled.projectedColumns) {
        const rawVal = rawRow[col.resultAlias];
        out[col.columnKey] =
          rawVal == null
            ? null
            : rawVal instanceof Date || col.dataxDataType === "DATE"
              ? formatDateTime(rawVal)
              : rawVal;
        auditOut[col.columnKey] = sanitizeExcelCell(rawVal, col.dataxDataType);
      }
      targetStream.write(`${first ? "" : ",\n"}${JSON.stringify(out)}`);
      auditSheet.addRow(auditOut).commit();
      first = false;
      rowCount++;
    }
    targetStream.write("\n]\n");
    targetStream.end();
    await auditOutputWb.commit().catch(() => {});
    return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile };
  }

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: targetStream,
    useSharedStrings: false,
    useStyles: true,
  });
  const sheet = workbook.addWorksheet("Export", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = compiled.projectedColumns.map((c) => ({
    header: c.displayLabel ?? c.columnKey,
    key: c.columnKey,
    width: Math.max((c.displayLabel ?? c.columnKey).length + 4, 19),
    style: c.dataxDataType === "DATE" ? { numFmt: "dd-mm-yyyy hh:mm:ss" } : undefined,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: compiled.projectedColumns.length },
  };

  for await (const rawRow of queryStream as AsyncIterable<Record<string, unknown>>) {
    if (rowCount >= env.MAX_ROWS_EXPORT) {
      truncated = true;
      break;
    }
    const out: Record<string, unknown> = {};
    for (const col of compiled.projectedColumns) {
      out[col.columnKey] = sanitizeExcelCell(rawRow[col.resultAlias], col.dataxDataType);
    }
    sheet.addRow(out).commit();
    auditSheet.addRow(out).commit();
    rowCount++;
  }

  if (truncated) {
    sheet.addRow({
      [compiled.projectedColumns[0]!.columnKey]: `NOTICE: Export truncated at ${env.MAX_ROWS_EXPORT} rows.`,
    }).commit();
  }

  await workbook.commit();
  await auditOutputWb.commit().catch(() => {});
  return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile };
  } finally {
    if (hasGtts) {
      await truncateSessionGtts(conn, exportExecId).catch(() => {});
    }
  }
}
