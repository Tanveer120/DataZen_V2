import crypto from "node:crypto";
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
  const safeReport = sanitizeExportFilename(reportCode || "REPORT").slice(0, 48);
  const safeUser = sanitizeExportFilename(username || "user").slice(0, 32);
  const timestamp = formatDateTime(now).replace(/ /g, "_").replace(/:/g, "-");
  const suffix = crypto.randomBytes(4).toString("hex");
  const base = `${safeReport}_${safeUser}_${timestamp}_${suffix}`;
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
  sensitiveParamNames?: string[];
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
  summary.addRow({ field: "Report Code", value: sanitizeExcelCell(opts.reportCode, "TEXT") }).commit();
  summary.addRow({ field: "Report Name", value: sanitizeExcelCell(opts.reportName, "TEXT") }).commit();
  summary.addRow({ field: "Executed By", value: sanitizeExcelCell(opts.username, "TEXT") }).commit();
  summary.addRow({ field: "Executed At (IST)", value: sanitizeExcelCell(opts.executedAt, "TEXT") }).commit();
  const colsText =
    opts.selectedColumns && opts.selectedColumns.length > 0
      ? opts.selectedColumns.slice(0, 60).join(", ").slice(0, 4000)
      : "(Default)";
  summary.addRow({
    field: "Selected Columns",
    value: sanitizeExcelCell(colsText, "TEXT"),
  }).commit();
  if (opts.filterTree && opts.filterTree.children.length > 0) {
    summary.addRow({
      field: "Filter Tree",
      value: sanitizeExcelCell(JSON.stringify(opts.filterTree).slice(0, 32_000), "TEXT"),
    }).commit();
  }

  const paramsSheet = wb.addWorksheet("Parameters");
  paramsSheet.columns = [
    { header: "Parameter", key: "param", width: 28 },
    { header: "Value", key: "value", width: 48 },
  ];
  paramsSheet.getRow(1).font = { bold: true };
  const sensitiveSet = new Set((opts.sensitiveParamNames ?? []).map((p) => p.toUpperCase()));
  const paramEntries = Object.entries(opts.parameters ?? {}).slice(0, 50);
  for (const [k, v] of paramEntries) {
    const safeKey = sanitizeExcelCell(k.slice(0, 128), "TEXT");
    if (sensitiveSet.has(k.toUpperCase())) {
      paramsSheet.addRow({ param: safeKey, value: "[REDACTED]" }).commit();
      continue;
    }
    const items = parseMultiValueItems(v).slice(0, 200);
    if (items.length === 0) {
      paramsSheet.addRow({ param: safeKey, value: "" }).commit();
    } else {
      for (const item of items) {
        const boundedItem = typeof item === "string" ? item.slice(0, 4000) : item;
        paramsSheet.addRow({ param: safeKey, value: sanitizeExcelCell(boundedItem, "TEXT") }).commit();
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
    header: String(sanitizeExcelCell(c.displayLabel ?? c.columnKey, "TEXT") ?? c.columnKey),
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

const SAFE_ARTIFACT_FILENAME_RE = /^[A-Za-z0-9._-]+\.xlsx$/;
const ARTIFACT_TS_RE = /(\d{2})-(\d{2})-(\d{4})_(\d{2})-(\d{2})-(\d{2})(?:_[0-9a-f]{8})?_(?:Input|Output)\.xlsx$/i;
const IST_OFFSET_MS = 330 * 60_000;

export function resolveSafeAuditArtifactPath(filename: string | undefined): string | null {
  if (!filename || typeof filename !== "string") return null;
  if (filename !== path.basename(filename) || !SAFE_ARTIFACT_FILENAME_RE.test(filename)) return null;
  const dir = getAuditArtifactsDir();
  const resolved = path.resolve(dir, filename);
  if (!resolved.startsWith(dir + path.sep)) return null;
  try {
    const lstat = fs.lstatSync(resolved);
    if (!lstat.isFile()) return null;
    const realDir = fs.realpathSync(dir);
    const realTarget = fs.realpathSync(resolved);
    if (!realTarget.startsWith(realDir + path.sep)) return null;
    return realTarget;
  } catch {
    return null;
  }
}

export function auditArtifactExists(filename: string | undefined): boolean {
  return resolveSafeAuditArtifactPath(filename) !== null;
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
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw validationError(`Invalid calendar date "${dateStr}".`);
  }
  const utcMs = endOfDay
    ? Date.UTC(y, mo - 1, d, 23, 59, 59, 999)
    : Date.UTC(y, mo - 1, d, 0, 0, 0, 0);
  return utcMs - IST_OFFSET_MS;
}

export function deleteAuditArtifactsByDateRange(opts: {
  fromDate?: string;
  toDate?: string;
}): { deletedCount: number } {
  const fromStr = typeof opts.fromDate === "string" ? opts.fromDate.trim() : "";
  const toStr = typeof opts.toDate === "string" ? opts.toDate.trim() : "";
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
    if (!SAFE_ARTIFACT_FILENAME_RE.test(entry)) continue;
    const fullPath = resolveSafeAuditArtifactPath(entry);
    if (!fullPath) continue;
    try {
      const tsMs = getArtifactTimestampMs(entry, fullPath);
      if (tsMs >= fromMs && tsMs <= toMs) {
        fs.unlinkSync(fullPath);
        deletedCount++;
      }
    } catch {
      // Skip files concurrently removed or locked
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
    if (!SAFE_ARTIFACT_FILENAME_RE.test(entry)) continue;
    const fullPath = resolveSafeAuditArtifactPath(entry);
    if (!fullPath) continue;
    try {
      const tsMs = getArtifactTimestampMs(entry, fullPath);
      if (tsMs < cutoffMs) {
        fs.unlinkSync(fullPath);
        deletedCount++;
      }
    } catch {
      // Skip files concurrently removed or locked
    }
  }
  return deletedCount;
}

export async function cleanupExpiredAuditArtifactsAsync(retentionDays: number, nowMs = Date.now()): Promise<number> {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  const cutoffMs = nowMs - retentionDays * 86_400_000;
  const dir = getAuditArtifactsDir();
  let entries: string[] = [];
  try {
    entries = await fs.promises.readdir(dir);
  } catch {
    return 0;
  }
  let deletedCount = 0;
  for (const entry of entries) {
    if (!SAFE_ARTIFACT_FILENAME_RE.test(entry)) continue;
    const candidate = path.resolve(dir, entry);
    if (!candidate.startsWith(dir + path.sep)) continue;
    try {
      const lst = await fs.promises.lstat(candidate);
      if (!lst.isFile()) continue;
      const m = entry.match(ARTIFACT_TS_RE);
      const tsMs = m
        ? Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - IST_OFFSET_MS
        : lst.mtimeMs;
      if (tsMs < cutoffMs) {
        await fs.promises.unlink(candidate);
        deletedCount++;
      }
    } catch {
      // Skip files concurrently removed or locked
    }
  }
  return deletedCount;
}
