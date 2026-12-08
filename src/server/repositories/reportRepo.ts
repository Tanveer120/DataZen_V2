import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import {
  parseAllowedExports,
  parseAllowedVisualizations,
  serializeAllowedExports,
  serializeAllowedVisualizations,
  type ExportFormat,
  type VisualizationType,
} from "../domain/reports/reportCapabilities.js";

export type VersionStatus = "DRAFT" | "TESTING" | "PUBLISHED" | "SUPERSEDED" | "ARCHIVED";
export type ReportMode = "VISUAL" | "SQL";

export interface ReportListItem {
  reportId: string;
  reportCode: string;
  reportName: string;
  description: string | null;
  categoryName: string | null;
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  currentVersionStatus: VersionStatus | null;
  currentReportMode: ReportMode | null;
  isArchived: boolean;
}

export interface ReportVersionRow {
  versionId: string;
  reportId: string;
  versionNumber: number;
  status: VersionStatus;
  reportMode: ReportMode;
  sqlMode: "WRAP" | "PLACEHOLDER" | null;
  rowLimit: number;
  timeoutSeconds: number;
  createdAt: Date;
  publishedAt: Date | null;
}

export interface ReportPermissionEntry {
  permissionId: string;
  reportId: string;
  granteeType: "ROLE" | "USER";
  granteeId: string;
  canRun: boolean;
  canExport: boolean;
  canEdit: boolean;
}

export interface ColumnRestrictionEntry {
  restrictionId: string;
  columnKey: string;
  granteeType: "ROLE" | "USER";
  granteeId: string;
  isHidden: boolean;
}

export async function listReportsWithDetails(
  conn: oracledb.Connection,
  filter: { search?: string; publishedOnly?: boolean }
): Promise<ReportListItem[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  let idx = 1;

  if (filter.search && filter.search.trim()) {
    const lo = idx++;
    const hi = idx++;
    where.push(`(UPPER(r.REPORT_NAME) LIKE '%' || UPPER(:${lo}) || '%' OR UPPER(r.REPORT_CODE) LIKE '%' || UPPER(:${hi}) || '%')`);
    binds.push(filter.search.trim(), filter.search.trim());
  }
  if (filter.publishedOnly) {
    where.push(`rv.STATUS = 'PUBLISHED'`);
    where.push(`r.IS_ARCHIVED = 'N'`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const res = await conn.execute<{
    REPORT_ID: Buffer;
    REPORT_CODE: string;
    REPORT_NAME: string;
    DESCRIPTION: string | null;
    CATEGORY_NAME: string | null;
    CURRENT_VERSION_ID: Buffer | null;
    VERSION_NUMBER: number | null;
    STATUS: VersionStatus | null;
    REPORT_MODE: ReportMode | null;
    IS_ARCHIVED: string;
  }>(
    `SELECT r.REPORT_ID, r.REPORT_CODE, r.REPORT_NAME, r.DESCRIPTION, r.IS_ARCHIVED,
            r.CURRENT_VERSION_ID, rc.CATEGORY_NAME,
            rv.VERSION_NUMBER, rv.STATUS, rv.REPORT_MODE
     FROM DZ_REPORTS r
     LEFT JOIN DZ_REPORT_CATEGORIES rc ON rc.CATEGORY_ID = r.CATEGORY_ID
     LEFT JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = r.CURRENT_VERSION_ID
     ${whereClause}
     ORDER BY r.REPORT_NAME
     FETCH NEXT 100 ROWS ONLY`,
    binds
  );

  return (res.rows ?? []).map((r) => ({
    reportId: rawToUuid(r.REPORT_ID),
    reportCode: r.REPORT_CODE,
    reportName: r.REPORT_NAME,
    description: r.DESCRIPTION,
    categoryName: r.CATEGORY_NAME,
    currentVersionId: r.CURRENT_VERSION_ID ? rawToUuid(r.CURRENT_VERSION_ID) : null,
    currentVersionNumber: r.VERSION_NUMBER,
    currentVersionStatus: r.STATUS,
    currentReportMode: r.REPORT_MODE,
    isArchived: r.IS_ARCHIVED === "Y",
  }));
}

export async function createReportWithDraft(
  conn: oracledb.Connection,
  input: { reportCode: string; reportName: string; description?: string; reportMode: ReportMode; ownerUserId: string; createdBy: string }
): Promise<{ reportId: string; versionId: string }> {
  const { uuid: reportId, raw: reportRaw } = newUuidRaw();
  const { uuid: versionId, raw: versionRaw } = newUuidRaw();
  const ownerRaw = uuidToRaw(input.ownerUserId);

  await conn.execute(
    `INSERT INTO DZ_REPORTS (REPORT_ID, REPORT_CODE, REPORT_NAME, DESCRIPTION, OWNER_USER_ID, CREATED_BY)
     VALUES (:1, :2, :3, :4, :5, :6)`,
    [reportRaw, input.reportCode.toUpperCase(), input.reportName, input.description ?? null, ownerRaw, input.createdBy]
  );

  await conn.execute(
    `INSERT INTO DZ_REPORT_VERSIONS (VERSION_ID, REPORT_ID, VERSION_NUMBER, STATUS, REPORT_MODE, SQL_MODE, CREATED_BY)
     VALUES (:1, :2, 1, 'DRAFT', :3, :4, :5)`,
    [versionRaw, reportRaw, input.reportMode, input.reportMode === "SQL" ? "WRAP" : null, input.createdBy]
  );

  await conn.execute(`UPDATE DZ_REPORTS SET CURRENT_VERSION_ID = :1 WHERE REPORT_ID = :2`, [versionRaw, reportRaw]);
  return { reportId, versionId };
}

export async function listVersions(conn: oracledb.Connection, reportId: string): Promise<ReportVersionRow[]> {
  const res = await conn.execute<{
    VERSION_ID: Buffer;
    REPORT_ID: Buffer;
    VERSION_NUMBER: number;
    STATUS: VersionStatus;
    REPORT_MODE: ReportMode;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    ROW_LIMIT: number;
    TIMEOUT_SECONDS: number;
    CREATED_AT: Date;
    PUBLISHED_AT: Date | null;
  }>(`SELECT * FROM DZ_REPORT_VERSIONS WHERE REPORT_ID = :1 ORDER BY VERSION_NUMBER DESC`, [uuidToRaw(reportId)]);
  return (res.rows ?? []).map((v) => ({
    versionId: rawToUuid(v.VERSION_ID),
    reportId: rawToUuid(v.REPORT_ID),
    versionNumber: v.VERSION_NUMBER,
    status: v.STATUS,
    reportMode: v.REPORT_MODE,
    sqlMode: v.SQL_MODE,
    rowLimit: v.ROW_LIMIT,
    timeoutSeconds: v.TIMEOUT_SECONDS,
    createdAt: v.CREATED_AT,
    publishedAt: v.PUBLISHED_AT,
  }));
}

export async function findVersionById(conn: oracledb.Connection, versionId: string): Promise<ReportVersionRow | null> {
  const res = await conn.execute<{
    VERSION_ID: Buffer;
    REPORT_ID: Buffer;
    VERSION_NUMBER: number;
    STATUS: VersionStatus;
    REPORT_MODE: ReportMode;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    ROW_LIMIT: number;
    TIMEOUT_SECONDS: number;
    CREATED_AT: Date;
    PUBLISHED_AT: Date | null;
  }>(`SELECT * FROM DZ_REPORT_VERSIONS WHERE VERSION_ID = :1`, [uuidToRaw(versionId)]);
  const v = res.rows?.[0];
  if (!v) return null;
  return {
    versionId: rawToUuid(v.VERSION_ID),
    reportId: rawToUuid(v.REPORT_ID),
    versionNumber: v.VERSION_NUMBER,
    status: v.STATUS,
    reportMode: v.REPORT_MODE,
    sqlMode: v.SQL_MODE,
    rowLimit: v.ROW_LIMIT,
    timeoutSeconds: v.TIMEOUT_SECONDS,
    createdAt: v.CREATED_AT,
    publishedAt: v.PUBLISHED_AT,
  };
}

export async function listReportPermissions(conn: oracledb.Connection, reportId: string): Promise<ReportPermissionEntry[]> {
  const res = await conn.execute<{
    PERMISSION_ID: Buffer;
    REPORT_ID: Buffer;
    GRANTEE_TYPE: "ROLE" | "USER";
    GRANTEE_ID: Buffer;
    CAN_RUN: string;
    CAN_EXPORT: string;
    CAN_EDIT: string;
  }>(`SELECT * FROM DZ_REPORT_PERMISSIONS WHERE REPORT_ID = :1`, [uuidToRaw(reportId)]);
  return (res.rows ?? []).map((p) => ({
    permissionId: rawToUuid(p.PERMISSION_ID),
    reportId: rawToUuid(p.REPORT_ID),
    granteeType: p.GRANTEE_TYPE,
    granteeId: rawToUuid(p.GRANTEE_ID),
    canRun: p.CAN_RUN === "Y",
    canExport: p.CAN_EXPORT === "Y",
    canEdit: p.CAN_EDIT === "Y",
  }));
}

export async function listColumnRestrictions(conn: oracledb.Connection, reportId: string): Promise<ColumnRestrictionEntry[]> {
  const res = await conn.execute<{
    RESTRICTION_ID: Buffer;
    COLUMN_KEY: string;
    GRANTEE_TYPE: "ROLE" | "USER";
    GRANTEE_ID: Buffer;
    IS_HIDDEN: string;
  }>(`SELECT * FROM DZ_REPORT_COLUMN_RESTRICTIONS WHERE REPORT_ID = :1`, [uuidToRaw(reportId)]);
  return (res.rows ?? []).map((r) => ({
    restrictionId: rawToUuid(r.RESTRICTION_ID),
    columnKey: r.COLUMN_KEY,
    granteeType: r.GRANTEE_TYPE,
    granteeId: rawToUuid(r.GRANTEE_ID),
    isHidden: r.IS_HIDDEN === "Y",
  }));
}

export async function upsertReportPermission(
  conn: oracledb.Connection,
  input: { reportId: string; granteeType: "ROLE" | "USER"; granteeId: string; canRun: boolean; canExport: boolean; canEdit: boolean; grantedBy: string }
): Promise<void> {
  const { raw: permId } = newUuidRaw();
  const rRaw = uuidToRaw(input.reportId);
  const gRaw = uuidToRaw(input.granteeId);
  await conn.execute(
    `MERGE INTO DZ_REPORT_PERMISSIONS rp
     USING (SELECT :1 AS RPT, :2 AS GTYPE, :3 AS GID FROM DUAL) s
     ON (rp.REPORT_ID = s.RPT AND rp.GRANTEE_TYPE = s.GTYPE AND rp.GRANTEE_ID = s.GID)
     WHEN MATCHED THEN UPDATE SET rp.CAN_RUN = :4, rp.CAN_EXPORT = :5, rp.CAN_EDIT = :6, rp.GRANTED_BY = :7
     WHEN NOT MATCHED THEN INSERT (PERMISSION_ID, REPORT_ID, GRANTEE_TYPE, GRANTEE_ID, CAN_RUN, CAN_EXPORT, CAN_EDIT, GRANTED_BY)
       VALUES (:8, :9, :10, :11, :12, :13, :14, :15)`,
    [
      rRaw, input.granteeType, gRaw,
      input.canRun ? "Y" : "N", input.canExport ? "Y" : "N", input.canEdit ? "Y" : "N", input.grantedBy,
      permId, rRaw, input.granteeType, gRaw,
      input.canRun ? "Y" : "N", input.canExport ? "Y" : "N", input.canEdit ? "Y" : "N", input.grantedBy,
    ]
  );
}

export async function deleteReportPermission(
  conn: oracledb.Connection,
  reportId: string,
  permissionId: string
): Promise<void> {
  await conn.execute(
    `DELETE FROM DZ_REPORT_PERMISSIONS WHERE REPORT_ID = :1 AND PERMISSION_ID = :2`,
    [uuidToRaw(reportId), uuidToRaw(permissionId)]
  );
}

/**
 * Filter a list of reports so non-admin users only see reports that either have
 * zero DZ_REPORT_PERMISSIONS rows or grant CAN_RUN='Y' to the user or one of their roles.
 */
export async function filterVisibleReportsForUser<T extends { reportId: string }>(
  conn: oracledb.Connection,
  reports: T[],
  actor: { userId: string; roleIds: string[]; isAdmin: boolean }
): Promise<T[]> {
  if (actor.isAdmin || reports.length === 0) return reports;

  const res = await conn.execute<{
    REPORT_ID: Buffer;
    GRANTEE_TYPE: "ROLE" | "USER";
    GRANTEE_ID: Buffer;
    CAN_RUN: string;
  }>(`SELECT REPORT_ID, GRANTEE_TYPE, GRANTEE_ID, CAN_RUN FROM DZ_REPORT_PERMISSIONS`);

  const byReport = new Map<
    string,
    Array<{ granteeType: "ROLE" | "USER"; granteeId: string; canRun: boolean }>
  >();
  for (const row of res.rows ?? []) {
    const rId = rawToUuid(row.REPORT_ID);
    const arr = byReport.get(rId) ?? [];
    arr.push({
      granteeType: row.GRANTEE_TYPE,
      granteeId: rawToUuid(row.GRANTEE_ID),
      canRun: row.CAN_RUN === "Y",
    });
    byReport.set(rId, arr);
  }

  return reports.filter((r) => {
    const grants = byReport.get(r.reportId);
    if (!grants || grants.length === 0) return true;
    return grants.some(
      (g) =>
        g.canRun &&
        ((g.granteeType === "USER" && g.granteeId === actor.userId) ||
          (g.granteeType === "ROLE" && actor.roleIds.includes(g.granteeId)))
    );
  });
}

export interface ReportSettings {
  reportId: string;
  allowedExports: ExportFormat[];
  allowedVisualizations: VisualizationType[];
}

export async function getReportSettings(
  conn: oracledb.Connection,
  reportId: string
): Promise<ReportSettings> {
  const res = await conn.execute<{
    ALLOWED_EXPORTS: string | null;
    ALLOWED_VISUALIZATIONS: string | null;
  }>(
    `SELECT ALLOWED_EXPORTS, ALLOWED_VISUALIZATIONS
     FROM DZ_REPORTS
     WHERE REPORT_ID = :1`,
    [uuidToRaw(reportId)]
  );
  const row = res.rows?.[0];
  return {
    reportId,
    allowedExports: parseAllowedExports(row?.ALLOWED_EXPORTS),
    allowedVisualizations: parseAllowedVisualizations(row?.ALLOWED_VISUALIZATIONS),
  };
}

export async function updateReportSettings(
  conn: oracledb.Connection,
  input: {
    reportId: string;
    allowedExports: readonly string[];
    allowedVisualizations: readonly string[];
  }
): Promise<ReportSettings> {
  const exportsVal = serializeAllowedExports(input.allowedExports);
  const vizVal = serializeAllowedVisualizations(input.allowedVisualizations);
  await conn.execute(
    `UPDATE DZ_REPORTS
     SET ALLOWED_EXPORTS = :1,
         ALLOWED_VISUALIZATIONS = :2,
         UPDATED_AT = SYSTIMESTAMP
     WHERE REPORT_ID = :3`,
    [exportsVal, vizVal, uuidToRaw(input.reportId)]
  );
  return {
    reportId: input.reportId,
    allowedExports: parseAllowedExports(exportsVal),
    allowedVisualizations: parseAllowedVisualizations(vizVal),
  };
}
