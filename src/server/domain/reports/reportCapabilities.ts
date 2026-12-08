export type ExportFormat = "xlsx" | "csv" | "json";
export type VisualizationType = "BAR" | "LINE" | "PIE" | "KPI";

export const ALL_EXPORT_FORMATS: readonly ExportFormat[] = ["xlsx", "csv", "json"];
export const ALL_VISUALIZATION_TYPES: readonly VisualizationType[] = ["BAR", "LINE", "PIE", "KPI"];

export const DEFAULT_ALLOWED_EXPORTS: ExportFormat[] = ["xlsx"];
export const DEFAULT_ALLOWED_VISUALIZATIONS: VisualizationType[] = [];

const VALID_EXPORTS = new Set<string>(ALL_EXPORT_FORMATS);
const VALID_VIZ = new Set<string>(ALL_VISUALIZATION_TYPES);

/**
 * Parse comma-separated ALLOWED_EXPORTS column value.
 * Defaults to ["xlsx"] when null/undefined; "NONE" yields [].
 */
export function parseAllowedExports(raw: string | null | undefined): ExportFormat[] {
  if (raw == null) return [...DEFAULT_ALLOWED_EXPORTS];
  const trimmed = raw.trim();
  if (!trimmed) return [...DEFAULT_ALLOWED_EXPORTS];
  if (trimmed.toUpperCase() === "NONE") return [];
  const parsed = trimmed
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ExportFormat => VALID_EXPORTS.has(s));
  return [...new Set(parsed)];
}

export function serializeAllowedExports(formats: readonly string[] | undefined): string {
  if (!formats || formats.length === 0) return "NONE";
  const valid = [...new Set(formats.map((f) => f.trim().toLowerCase()).filter((f) => VALID_EXPORTS.has(f)))];
  return valid.length > 0 ? valid.join(",") : "NONE";
}

/**
 * Parse comma-separated ALLOWED_VISUALIZATIONS column value.
 * Defaults to [] (no visualization) when null/undefined/"NONE".
 */
export function parseAllowedVisualizations(raw: string | null | undefined): VisualizationType[] {
  if (raw == null) return [...DEFAULT_ALLOWED_VISUALIZATIONS];
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === "NONE") return [];
  const parsed = trimmed
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is VisualizationType => VALID_VIZ.has(s));
  return [...new Set(parsed)];
}

export function serializeAllowedVisualizations(viz: readonly string[] | undefined): string {
  if (!viz || viz.length === 0) return "NONE";
  const valid = [...new Set(viz.map((v) => v.trim().toUpperCase()).filter((v) => VALID_VIZ.has(v)))];
  return valid.length > 0 ? valid.join(",") : "NONE";
}
