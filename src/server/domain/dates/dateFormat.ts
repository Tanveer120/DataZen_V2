const DD_MM_YYYY_HH_MM_SS_RE = /^\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2}$/;
const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata (UTC+05:30)

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Format a Date or date-like value as `DD-MM-YYYY HH:MM:SS` in Indian Standard Time (IST, UTC+05:30).
 * Returns `""` for null/undefined/empty, or `String(val)` if unparseable.
 */
export function formatDateTime(val: unknown): string {
  if (val == null || val === "") return "";
  if (typeof val === "string" && DD_MM_YYYY_HH_MM_SS_RE.test(val.trim())) {
    return val.trim();
  }

  const d = val instanceof Date ? val : new Date(String(val));
  if (!Number.isFinite(d.getTime())) {
    return String(val);
  }

  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const dd = pad2(ist.getUTCDate());
  const mm = pad2(ist.getUTCMonth() + 1);
  const yyyy = String(ist.getUTCFullYear()).padStart(4, "0");
  const hh = pad2(ist.getUTCHours());
  const mi = pad2(ist.getUTCMinutes());
  const ss = pad2(ist.getUTCSeconds());
  return `${dd}-${mm}-${yyyy} ${hh}:${mi}:${ss}`;
}

/**
 * Format a table cell value, converting Date objects or DATE-typed columns to `DD-MM-YYYY HH:MM:SS`.
 */
export function formatCellValue(val: unknown, dataType?: string): string {
  if (val == null) return "";
  if (val instanceof Date || dataType === "DATE") {
    return formatDateTime(val);
  }
  return String(val);
}
