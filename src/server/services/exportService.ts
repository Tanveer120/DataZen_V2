import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import type { Writable } from "node:stream";
import ExcelJS from "exceljs";
import oracledb from "oracledb";
import { getEnv } from "../config/env.js";
import { getLogger } from "../config/logger.js";
import { newUuidRaw, uuidToRaw } from "../db/raw.js";
import { beginReadOnlyTransaction, endReadOnlyTransaction, markConnectionDirty } from "../db/pool.js";
import { prepareLargeMultiValueGtts, truncateSessionGttsOrDestroy } from "../db/gtt.js";
import { authzError, notFoundError, validationError } from "../domain/errors/AppError.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { parseAllowedExports } from "../domain/reports/reportCapabilities.js";
import { extractVisualBaseFilterBinds } from "../domain/visual/queryBuilder.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";
import { registerInFlight, unregisterInFlight } from "./executionTracker.js";
import { acquireUserSlot, releaseUserSlot } from "./semaphore.js";
import { getEffectiveMaxRowsExport } from "./settingsService.js";
import { validateAndBuildRuntimeParameters, type RuntimeParamDef } from "./runnerService.js";
import {
  buildAuditArtifactNames,
  getAuditArtifactsDir,
  writeExecutionInputFile,
} from "./executionAuditFiles.js";
import { compileQuery, type AuthorizationContext, type CompilerColumnMeta, type CompilerFilterFieldMeta } from "../domain/compiler/compiler.js";
import { validateAndNormalizeFilterTree, type FilterGroup } from "../domain/filters/filterTree.js";
import type { ExportTokenPayload } from "./downloadToken.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";
import type { OperatorCode } from "../domain/operators/catalogue.js";

const FORMULA_PREFIX_RE = /^(?:[=+\-@\t\r\n]|[\s\u00A0]+[=+\-@])/;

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

export async function writeWithBackpressure(
  stream: Writable,
  chunk: string,
  abortSignal?: AbortSignal
): Promise<boolean> {
  if (stream.destroyed || stream.writableEnded || abortSignal?.aborted) {
    return false;
  }
  if (!stream.write(chunk)) {
    try {
      await once(stream, "drain", abortSignal ? { signal: abortSignal } : undefined);
    } catch {
      // Client disconnected/aborted while draining: exit cleanly so semaphore/connection release runs
      return false;
    }
  }
  return true;
}

export interface PreparedReportExport {
  reportCode: string;
  sqlText: string;
  sqlMode: "WRAP" | "PLACEHOLDER";
  visualBaseBinds: Record<string, unknown>;
  maxRowsExport: number;
  authz: AuthorizationContext;
  paramDefs: RuntimeParamDef[];
  sensitiveParamNames: string[];
  filterTree: FilterGroup | null;
}

export async function prepareReportExport(
  conn: oracledb.Connection,
  payload: ExportTokenPayload
): Promise<PreparedReportExport> {
  const env = getEnv();
  const rRaw = uuidToRaw(payload.reportId);

  const rptRes = await conn.execute<{
    REPORT_CODE: string;
    ALLOWED_EXPORTS: string | null;
    VERSION_ID: Buffer | null;
    STATUS: string | null;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    SQL_TEXT: string | null;
    VISUAL_DEFINITION_JSON?: string | null;
  }>(
    `SELECT r.REPORT_CODE, r.ALLOWED_EXPORTS, rv.VERSION_ID, rv.STATUS, rv.SQL_MODE, rv.SQL_TEXT, rv.VISUAL_DEFINITION_JSON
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
    EXPRESSION: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_CASE_INSENSITIVE: string;
    IS_LARGE_INPUT_ENABLED: string;
  }>(`SELECT * FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1`, [rpt.VERSION_ID]);

  const filterFields: CompilerFilterFieldMeta[] = [];
  for (const ff of ffRes.rows ?? []) {
    if (!payload.isAdmin && ff.IS_SENSITIVE === "Y") continue;
    const sourceCol = (ff.SOURCE_COLUMN_KEY ?? ff.FIELD_KEY).toUpperCase();
    if (!payload.isAdmin && restrictedColKeys.has(sourceCol)) continue;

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

  const paramRes = await conn.execute<{
    PARAM_NAME: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_REQUIRED?: string;
    IS_MULTI_VALUE: string;
    IS_SENSITIVE?: string | null;
    DEFAULT_VALUE?: string | null;
  }>(
    `SELECT PARAM_NAME, DATAX_DATA_TYPE, IS_REQUIRED, IS_MULTI_VALUE, IS_SENSITIVE, DEFAULT_VALUE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`,
    [rpt.VERSION_ID]
  );
  const sensitiveParamNames: string[] = [];
  const paramDefs: RuntimeParamDef[] = (paramRes.rows ?? []).map((p) => {
    const isSensitive = p.IS_SENSITIVE === "Y";
    if (isSensitive) sensitiveParamNames.push(p.PARAM_NAME);
    return {
      paramName: p.PARAM_NAME,
      dataxDataType: p.DATAX_DATA_TYPE ?? "TEXT",
      isRequired: p.IS_REQUIRED === "Y",
      isMultiValue: p.IS_MULTI_VALUE === "Y",
      defaultValue: p.DEFAULT_VALUE ?? null,
    };
  });

  const allowedFieldKeys = new Set(filterFields.map((f) => f.fieldKey));
  const filterTree = validateAndNormalizeFilterTree(payload.filterTree ?? null, allowedFieldKeys, {
    maxDepth: env.MAX_FILTER_DEPTH,
    maxNodes: env.MAX_FILTER_NODES,
  });
  const maxRowsExport = await getEffectiveMaxRowsExport(conn);

  return {
    reportCode: rpt.REPORT_CODE,
    sqlText: rpt.SQL_TEXT,
    sqlMode: rpt.SQL_MODE ?? "WRAP",
    visualBaseBinds: extractVisualBaseFilterBinds(rpt.VISUAL_DEFINITION_JSON),
    maxRowsExport,
    authz,
    paramDefs,
    sensitiveParamNames,
    filterTree,
  };
}

export async function streamPreparedExport(
  conn: oracledb.Connection,
  prepared: PreparedReportExport,
  payload: ExportTokenPayload,
  targetStream: Writable,
  onBeforeStreamStart: (filename: string) => void
): Promise<{ rowCount: number; truncated: boolean; reportCode: string; inputFile: string; outputFile: string; aborted?: boolean }> {
  const env = getEnv();
  const logger = getLogger();
  const format = payload.format ?? "xlsx";
  const maxRows = prepared.maxRowsExport || env.MAX_ROWS_EXPORT;
  const multiValueParams = prepared.paramDefs.filter((p) => p.isMultiValue).map((p) => p.paramName);
  const declaredParameters = new Set(prepared.paramDefs.map((p) => p.paramName.toUpperCase()));

  acquireUserSlot(payload.userId, env.MAX_CONCURRENT_EXECUTIONS_PER_USER);

  const { uuid: exportExecId } = newUuidRaw();
  const timeoutMs = env.EXPORT_TIMEOUT_SEC * 1000;
  const exportSession = {
    executionId: exportExecId,
    userId: payload.userId,
    conn,
    deadlineMs: Date.now() + timeoutMs,
    cancelled: false,
    timedOut: false,
    broken: false,
  };
  let hasAttemptedGtt = false;
  let queryStream: ReturnType<oracledb.Connection["queryStream"]> | null = null;
  let streamError: unknown = null;
  let auditOutputWb: ExcelJS.stream.xlsx.WorkbookWriter | null = null;
  let auditOutputPath = "";
  let auditCommitted = false;
  let breakTimer: ReturnType<typeof setTimeout> | null = null;
  const abortController = new AbortController();

  const onClientClose = () => {
    if (targetStream.writableEnded) return;
    exportSession.cancelled = true;
    exportSession.broken = true;
    abortController.abort();
    queryStream?.destroy();
    conn.break().catch(() => {});
  };
  targetStream.on("close", onClientClose);
  targetStream.on("error", onClientClose);

  try {
    const validatedParams = validateAndBuildRuntimeParameters(payload.parameters, prepared.paramDefs);
    hasAttemptedGtt = prepared.paramDefs.some((p) => p.isMultiValue);
    const gttParams = await prepareLargeMultiValueGtts(
      conn,
      exportExecId,
      validatedParams,
      prepared.paramDefs
    );

    const compiled = compileQuery({
      adminSql: prepared.sqlText,
      filterMode: prepared.sqlMode,
      authz: prepared.authz,
      selectedColumns: payload.selectedColumns,
      filterTree: prepared.filterTree,
      sorts: payload.sorts,
      adminBinds: validatedParams,
      reservedBaseBinds: prepared.visualBaseBinds,
      declaredParameters,
      multiValueParams,
      gttParams,
      executionId: exportExecId,
      page: 1,
      pageSize: maxRows,
      isExport: true,
    });

    const rpt = { REPORT_CODE: prepared.reportCode };
    registerInFlight(exportSession);
    breakTimer = setTimeout(() => {
      exportSession.timedOut = true;
      exportSession.broken = true;
      abortController.abort();
      queryStream?.destroy();
      conn.break().catch(() => {});
    }, timeoutMs);
    breakTimer.unref();

    await beginReadOnlyTransaction(conn);
    conn.callTimeout = timeoutMs;
    // Open Oracle stream BEFORE writing HTTP headers so pre-stream errors return styled HTML
    queryStream = conn.queryStream(
      compiled.sql,
      compiled.bindParams as unknown as oracledb.BindParameters,
      { outFormat: oracledb.OUT_FORMAT_OBJECT, fetchArraySize: 1000 }
    );
    // Attach error handler immediately so early disconnects cannot crash Node with unhandled 'error'
    queryStream.on("error", (err) => {
      streamError = err;
    });

    const stamp = formatDateTime(new Date()).replace(/[: ]/g, "-");
    const filename = `${sanitizeExportFilename(rpt.REPORT_CODE)}_${stamp}.${format}`;
    const artifactNames = buildAuditArtifactNames(rpt.REPORT_CODE, payload.username);
    auditOutputPath = path.join(getAuditArtifactsDir(), path.basename(artifactNames.outputFile));

    await writeExecutionInputFile({
      filename: artifactNames.inputFile,
      reportCode: rpt.REPORT_CODE,
      reportName: rpt.REPORT_CODE,
      username: payload.username,
      executedAt: artifactNames.timestamp,
      selectedColumns: payload.selectedColumns,
      parameters: validatedParams,
      sensitiveParamNames: prepared.sensitiveParamNames,
      filterTree: prepared.filterTree,
    }).catch((err) => logger.warn({ err }, "Failed to write export audit input artifact"));

    auditOutputWb = new ExcelJS.stream.xlsx.WorkbookWriter({
      filename: auditOutputPath,
      useSharedStrings: false,
      useStyles: true,
    });
    const auditSheet = auditOutputWb.addWorksheet("Output", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    auditSheet.columns = compiled.projectedColumns.map((c) => ({
      header: String(sanitizeExcelCell(c.displayLabel ?? c.columnKey, "TEXT") ?? c.columnKey),
      key: c.columnKey,
      width: Math.max((c.displayLabel ?? c.columnKey).length + 4, 19),
      style: c.dataxDataType === "DATE" ? { numFmt: "dd-mm-yyyy hh:mm:ss" } : undefined,
    }));
    auditSheet.getRow(1).font = { bold: true };

    onBeforeStreamStart(filename);

    let rowCount = 0;
    let truncated = false;
    let aborted = false;

    if (format === "csv") {
      const csvCell = (val: unknown): string => {
        const s = val == null ? "" : val instanceof Date ? formatDateTime(val) : String(val);
        return `"${s.replace(/"/g, '""')}"`;
      };
      const hdrOk = await writeWithBackpressure(
        targetStream,
        `${compiled.projectedColumns.map((c) => csvCell(sanitizeExcelCell(c.displayLabel ?? c.columnKey, "TEXT"))).join(",")}\r\n`,
        abortController.signal
      );
      if (!hdrOk) {
        aborted = true;
      } else {
        for await (const rawRow of queryStream as AsyncIterable<Record<string, unknown>>) {
          if (exportSession.cancelled || exportSession.timedOut) {
            aborted = true;
            break;
          }
          if (rowCount >= maxRows) {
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
          const wrote = await writeWithBackpressure(targetStream, `${line}\r\n`, abortController.signal);
          if (!wrote) {
            aborted = true;
            break;
          }
          auditSheet.addRow(auditOut).commit();
          rowCount++;
        }
      }
      if (!aborted && !streamError) {
        targetStream.end();
        await auditOutputWb.commit().then(() => { auditCommitted = true; }).catch((err) => logger.warn({ err }, "Failed to commit export audit output"));
      }
      return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile, aborted };
    }

    if (format === "json") {
      const startOk = await writeWithBackpressure(targetStream, "[\n", abortController.signal);
      let first = true;
      if (!startOk) {
        aborted = true;
      } else {
        for await (const rawRow of queryStream as AsyncIterable<Record<string, unknown>>) {
          if (exportSession.cancelled || exportSession.timedOut) {
            aborted = true;
            break;
          }
          if (rowCount >= maxRows) {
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
          const wrote = await writeWithBackpressure(targetStream, `${first ? "" : ",\n"}${JSON.stringify(out)}`, abortController.signal);
          if (!wrote) {
            aborted = true;
            break;
          }
          auditSheet.addRow(auditOut).commit();
          first = false;
          rowCount++;
        }
      }
      if (!aborted && !streamError) {
        await writeWithBackpressure(targetStream, "\n]\n", abortController.signal);
        targetStream.end();
        await auditOutputWb.commit().then(() => { auditCommitted = true; }).catch((err) => logger.warn({ err }, "Failed to commit export audit output"));
      }
      return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile, aborted };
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
      header: String(sanitizeExcelCell(c.displayLabel ?? c.columnKey, "TEXT") ?? c.columnKey),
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
      if (exportSession.cancelled || exportSession.timedOut) {
        aborted = true;
        break;
      }
      if (rowCount >= maxRows) {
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

    if (!aborted && !streamError) {
      if (truncated) {
        sheet.addRow({
          [compiled.projectedColumns[0]!.columnKey]: `NOTICE: Export truncated at ${maxRows} rows.`,
        }).commit();
      }
      await workbook.commit();
      await auditOutputWb.commit().then(() => { auditCommitted = true; }).catch((err) => logger.warn({ err }, "Failed to commit export audit output"));
    }
    return { rowCount, truncated, reportCode: rpt.REPORT_CODE, inputFile: artifactNames.inputFile, outputFile: artifactNames.outputFile, aborted };
  } finally {
    if (breakTimer) clearTimeout(breakTimer);
    targetStream.off("close", onClientClose);
    targetStream.off("error", onClientClose);
    queryStream?.destroy();
    unregisterInFlight(exportExecId);
    if (!auditCommitted && auditOutputPath) {
      void fs.promises.unlink(auditOutputPath).catch(() => {});
    }
    if (exportSession.broken || exportSession.cancelled || exportSession.timedOut) {
      markConnectionDirty(conn);
    } else {
      await endReadOnlyTransaction(conn);
      if (hasAttemptedGtt) {
        await truncateSessionGttsOrDestroy(conn, exportExecId, markConnectionDirty);
      }
    }
    releaseUserSlot(payload.userId);
  }
}

export async function prepareAndStreamExport(
  conn: oracledb.Connection,
  payload: ExportTokenPayload,
  targetStream: Writable,
  onBeforeStreamStart: (filename: string) => void
): Promise<{ rowCount: number; truncated: boolean; reportCode: string; inputFile: string; outputFile: string }> {
  const prepared = await prepareReportExport(conn, payload);
  return streamPreparedExport(conn, prepared, payload, targetStream, onBeforeStreamStart);
}
