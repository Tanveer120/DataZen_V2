import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { getEnv } from "../config/env.js";
import { validationError } from "../domain/errors/AppError.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { parseMultiValueItems } from "../domain/compiler/compiler.js";
import { sanitizeExcelCell, sanitizeExportFilename } from "./exportService.js";
import type { FilterGroup } from "../domain/filters/filterTree.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";

export function getAuditArtifactsDir(): string {
  const dir = path.resolve(getEnv().LOG_DIR, "audit-artifacts");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function buildAuditArtifactNames(
  reportCode: string,
  username: string,
  now = new Date()
): { inputFile: string; outputFile: string; timestamp: string } {
  const safeReport = sanitizeExportFilename(reportCode || "REPORT");
  const safeUser = sanitizeExportFilename(username || "user");
  const timestamp = formatDateTime(now).replace(/ /g, "_").replace(/:/g, "-");
  const base = `${safeReport}_${safeUser}_${timestamp}`;
  return {
    inputFile: `${base}_Input.xlsx`,
    outputFile: `${base}_Output.xlsx`,
    timestamp: formatDateTime(now),
  };
}

export async function writeExecutionInputFile(opts: {
  filename: string;
  reportCode: string;
  reportName: string;
  username: string;
  executedAt: string;
  selectedColumns?: string[];
  parameters?: Record<string, unknown>;
  filterTree?: FilterGroup | null;
}): Promise<string> {
  const dir = getAuditArtifactsDir();
  const fullPath = path.join(dir, path.basename(opts.filename));

  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: fullPath,
    useSharedStrings: false,
    useStyles: true,
  });

  const summary = wb.addWorksheet("Summary");
  summary.columns = [
    { header: "Field", key: "field", width: 24 },
    { header: "Value", key: "value", width: 64 },
  ];
  summary.getRow(1).font = { bold: true };
  summary.addRow({ field: "Report Code", value: opts.reportCode }).commit();
  summary.addRow({ field: "Report Name", value: opts.reportName }).commit();
  summary.addRow({ field: "Executed By", value: opts.username }).commit();
  summary.addRow({ field: "Executed At (IST)", value: opts.executedAt }).commit();
  summary.addRow({
    field: "Selected Columns",
    value: opts.selectedColumns && opts.selectedColumns.length > 0 ? opts.selectedColumns.join(", ") : "(Default)",
  }).commit();
  if (opts.filterTree && opts.filterTree.children.length > 0) {
    summary.addRow({ field: "Filter Tree", value: JSON.stringify(opts.filterTree) }).commit();
  }

  const paramsSheet = wb.addWorksheet("Parameters");
  paramsSheet.columns = [
    { header: "Parameter", key: "param", width: 28 },
    { header: "Value", key: "value", width: 48 },
  ];
  paramsSheet.getRow(1).font = { bold: true };
  for (const [k, v] of Object.entries(opts.parameters ?? {})) {
    const items = parseMultiValueItems(v);
    if (items.length === 0) {
      paramsSheet.addRow({ param: k, value: "" }).commit();
    } else {
      for (const item of items) {
        paramsSheet.addRow({ param: k, value: sanitizeExcelCell(item, "TEXT") }).commit();
      }
    }
  }

  await wb.commit();
  return fullPath;
}

export async function writeExecutionOutputFile(opts: {
  filename: string;
  columns: Array<{ columnKey: string; displayLabel?: string; dataxDataType?: DataxDataType }>;
  rows: Record<string, unknown>[];
}): Promise<string> {
  const dir = getAuditArtifactsDir();
  const fullPath = path.join(dir, path.basename(opts.filename));

  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: fullPath,
    useSharedStrings: false,
    useStyles: true,
  });

  const sheet = wb.addWorksheet("Output", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = opts.columns.map((c) => ({
    header: c.displayLabel ?? c.columnKey,
    key: c.columnKey,
    width: Math.max((c.displayLabel ?? c.columnKey).length + 4, 18),
    style: c.dataxDataType === "DATE" ? { numFmt: "dd-mm-yyyy hh:mm:ss" } : undefined,
  }));
  sheet.getRow(1).font = { bold: true };

  for (const r of opts.rows) {
    const out: Record<string, unknown> = {};
    for (const c of opts.columns) {
      out[c.columnKey] = sanitizeExcelCell(r[c.columnKey], c.dataxDataType);
    }
    sheet.addRow(out).commit();
  }

  await wb.commit();
  return fullPath;
}

const ARTIFACT_TS_RE = /(\d{2})-(\d{2})-(\d{4})_(\d{2})-(\d{2})-(\d{2})_(?:Input|Output)\.xlsx$/i;
const IST_OFFSET_MS = 330 * 60_000;

export function auditArtifactExists(filename: string | undefined): boolean {
  if (!filename) return false;
  const safe = path.basename(filename);
  if (!safe.endsWith(".xlsx")) return false;
  const dir = getAuditArtifactsDir();
  const resolved = path.resolve(dir, safe);
  return resolved.startsWith(dir + path.sep) && fs.existsSync(resolved);
}

function getArtifactTimestampMs(filename: string, fullPath: string): number {
  const m = filename.match(ARTIFACT_TS_RE);
  if (m) {
    const [, dd, mm, yyyy, hh, mi, ss] = m;
    const utcMs = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss));
    return utcMs - IST_OFFSET_MS;
  }
  return fs.statSync(fullPath).mtimeMs;
}

function parseIstDateBound(dateStr: string, endOfDay: boolean): number {
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    throw validationError(`Invalid date "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const [, yyyy, mm, dd] = m;
  const utcMs = endOfDay
    ? Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), 23, 59, 59, 999)
    : Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), 0, 0, 0, 0);
  return utcMs - IST_OFFSET_MS;
}

export function deleteAuditArtifactsByDateRange(opts: {
  fromDate?: string;
  toDate?: string;
}): { deletedCount: number } {
  const fromStr = opts.fromDate?.trim() || "";
  const toStr = opts.toDate?.trim() || "";
  if (!fromStr && !toStr) {
    throw validationError("Select at least a From Date or To Date to delete audit files.");
  }

  const fromMs = fromStr ? parseIstDateBound(fromStr, false) : -Infinity;
  const toMs = toStr ? parseIstDateBound(toStr, true) : Infinity;
  if (fromMs > toMs) {
    throw validationError("From Date must be on or before To Date.");
  }

  const dir = getAuditArtifactsDir();
  let deletedCount = 0;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".xlsx")) continue;
    const fullPath = path.join(dir, entry);
    const tsMs = getArtifactTimestampMs(entry, fullPath);
    if (tsMs >= fromMs && tsMs <= toMs) {
      fs.unlinkSync(fullPath);
      deletedCount++;
    }
  }
  return { deletedCount };
}

export function cleanupExpiredAuditArtifacts(retentionDays: number, nowMs = Date.now()): number {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  const cutoffMs = nowMs - retentionDays * 86_400_000;
  const dir = getAuditArtifactsDir();
  let deletedCount = 0;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".xlsx")) continue;
    const fullPath = path.join(dir, entry);
    const tsMs = getArtifactTimestampMs(entry, fullPath);
    if (tsMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      deletedCount++;
    }
  }
  return deletedCount;
}
