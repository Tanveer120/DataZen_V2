import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { AppError } from "../domain/errors/AppError.js";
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
  ownerUserId: string;
  isRestricted: boolean;
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  currentVersionStatus: VersionStatus | null;
  currentReportMode: ReportMode | null;
  isArchived: boolean;
  canEdit?: boolean;
}

export interface ReportAccessMeta {
  reportId: string;
  ownerUserId: string;
  isRestricted: boolean;
  isArchived: boolean;
}

export async function getReportAccessMeta(
  conn: oracledb.Connection,
  reportId: string
): Promise<ReportAccessMeta | null> {
  const res = await conn.execute<{
    REPORT_ID: Buffer;
    OWNER_USER_ID: Buffer;
    IS_RESTRICTED: string;
    IS_ARCHIVED: string;
  }>(
    `SELECT REPORT_ID, OWNER_USER_ID, IS_RESTRICTED, IS_ARCHIVED
     FROM DZ_REPORTS
     WHERE REPORT_ID = :1`,
    [uuidToRaw(reportId)]
  );
  const r = res.rows?.[0];
  if (!r) return null;
  return {
    reportId: rawToUuid(r.REPORT_ID),
    ownerUserId: rawToUuid(r.OWNER_USER_ID),
    isRestricted: r.IS_RESTRICTED !== "N",
    isArchived: r.IS_ARCHIVED === "Y",
  };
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

export interface ListReportsFilter {
  search?: string;
  publishedOnly?: boolean;
  category?: string;
  favoriteUserId?: string;
  viewer?: {
    userId: string;
    roleIds: string[];
    isAdmin: boolean;
    canEditAny?: boolean;
    draftScopeOnly?: boolean;
    editOnly?: boolean;
  };
}

export async function listReportsWithDetails(
  conn: oracledb.Connection,
  filter: ListReportsFilter
): Promise<ReportListItem[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  const pushBind = (val: unknown): string => {
    binds.push(val);
    return `:${binds.length}`;
  };

  if (filter.search && filter.search.trim()) {
    const s = filter.search.trim().toUpperCase().replace(/[\\%_]/g, "\\$&");
    const b1 = pushBind(s);
    const b2 = pushBind(s);
    where.push(`(UPPER(r.REPORT_NAME) LIKE '%' || ${b1} || '%' ESCAPE '\\' OR UPPER(r.REPORT_CODE) LIKE '%' || ${b2} || '%' ESCAPE '\\')`);
  }
  if (filter.publishedOnly) {
    where.push(`rv.STATUS = 'PUBLISHED'`);
    where.push(`r.IS_ARCHIVED = 'N'`);
  }
  if (filter.category && filter.category.trim() && filter.category.trim().toLowerCase() !== "all") {
    const catBind = pushBind(filter.category.trim());
    where.push(`UPPER(COALESCE(rc.CATEGORY_NAME, 'General')) = UPPER(${catBind})`);
  }
  if (filter.favoriteUserId) {
    const favBind = pushBind(uuidToRaw(filter.favoriteUserId));
    where.push(
      `EXISTS (SELECT 1 FROM DZ_REPORT_FAVORITES fav WHERE fav.REPORT_ID = r.REPORT_ID AND fav.USER_ID = ${favBind})`
    );
  }

  let canEditExpr = `'N'`;
  const viewer = filter.viewer;
  if (viewer) {
    if (viewer.isAdmin) {
      canEditExpr = `'Y'`;
    } else {
      const userRaw = uuidToRaw(viewer.userId);
      const roleRaws = viewer.roleIds.map(uuidToRaw);
      const buildGranteeMatch = (alias: string): string => {
        const uBind = pushBind(userRaw);
        if (roleRaws.length === 0) {
          return `(${alias}.GRANTEE_TYPE = 'USER' AND ${alias}.GRANTEE_ID = ${uBind})`;
        }
        const roleBinds = roleRaws.map((rr) => pushBind(rr)).join(", ");
        return `((${alias}.GRANTEE_TYPE = 'USER' AND ${alias}.GRANTEE_ID = ${uBind}) OR (${alias}.GRANTEE_TYPE = 'ROLE' AND ${alias}.GRANTEE_ID IN (${roleBinds})))`;
      };

      if (viewer.canEditAny) {
        canEditExpr = `'Y'`;
      } else {
        const ownerEditBind = pushBind(userRaw);
        const grantEditMatch = buildGranteeMatch("pe");
        canEditExpr = `CASE WHEN r.OWNER_USER_ID = ${ownerEditBind} OR EXISTS (SELECT 1 FROM DZ_REPORT_PERMISSIONS pe WHERE pe.REPORT_ID = r.REPORT_ID AND pe.CAN_EDIT = 'Y' AND ${grantEditMatch}) THEN 'Y' ELSE 'N' END`;
      }

      if (viewer.editOnly) {
        if (!viewer.canEditAny) {
          const oBind = pushBind(userRaw);
          const editMatch = buildGranteeMatch("pe2");
          where.push(
            `(r.OWNER_USER_ID = ${oBind} OR EXISTS (SELECT 1 FROM DZ_REPORT_PERMISSIONS pe2 WHERE pe2.REPORT_ID = r.REPORT_ID AND pe2.CAN_EDIT = 'Y' AND ${editMatch}))`
          );
        }
      } else {
        const ownerVisBind = pushBind(userRaw);
        const visMatch = buildGranteeMatch("pv");
        const runPermClause = `(r.OWNER_USER_ID = ${ownerVisBind} OR (r.IS_RESTRICTED = 'N' AND NOT EXISTS (SELECT 1 FROM DZ_REPORT_PERMISSIONS p0 WHERE p0.REPORT_ID = r.REPORT_ID)) OR EXISTS (SELECT 1 FROM DZ_REPORT_PERMISSIONS pv WHERE pv.REPORT_ID = r.REPORT_ID AND (pv.CAN_RUN = 'Y' OR pv.CAN_EDIT = 'Y') AND ${visMatch}))`;

        if (viewer.draftScopeOnly && !viewer.canEditAny) {
          const draftOwnerBind = pushBind(userRaw);
          const draftEditMatch = buildGranteeMatch("pd");
          where.push(
            `((rv.STATUS = 'PUBLISHED' AND r.IS_ARCHIVED = 'N' AND ${runPermClause}) OR r.OWNER_USER_ID = ${draftOwnerBind} OR EXISTS (SELECT 1 FROM DZ_REPORT_PERMISSIONS pd WHERE pd.REPORT_ID = r.REPORT_ID AND pd.CAN_EDIT = 'Y' AND ${draftEditMatch}))`
          );
        } else {
          where.push(runPermClause);
        }
      }
    }
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const res = await conn.execute<{
    REPORT_ID: Buffer;
    REPORT_CODE: string;
    REPORT_NAME: string;
    DESCRIPTION: string | null;
    CATEGORY_NAME: string | null;
    OWNER_USER_ID: Buffer;
    IS_RESTRICTED: string;
    CURRENT_VERSION_ID: Buffer | null;
    VERSION_NUMBER: number | null;
    STATUS: VersionStatus | null;
    REPORT_MODE: ReportMode | null;
    IS_ARCHIVED: string;
    CAN_EDIT_FLAG: string;
  }>(
    `SELECT r.REPORT_ID, r.REPORT_CODE, r.REPORT_NAME, r.DESCRIPTION, r.IS_ARCHIVED,
            r.OWNER_USER_ID, r.IS_RESTRICTED,
            r.CURRENT_VERSION_ID, rc.CATEGORY_NAME,
            rv.VERSION_NUMBER, rv.STATUS, rv.REPORT_MODE,
            ${canEditExpr} AS CAN_EDIT_FLAG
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
    ownerUserId: r.OWNER_USER_ID ? rawToUuid(r.OWNER_USER_ID) : "",
    isRestricted: r.IS_RESTRICTED !== "N",
    currentVersionId: r.CURRENT_VERSION_ID ? rawToUuid(r.CURRENT_VERSION_ID) : null,
    currentVersionNumber: r.VERSION_NUMBER,
    currentVersionStatus: r.STATUS,
    currentReportMode: r.REPORT_MODE,
    isArchived: r.IS_ARCHIVED === "Y",
    canEdit: r.CAN_EDIT_FLAG === "Y",
  }));
}

export async function createReportWithDraft(
  conn: oracledb.Connection,
  input: {
    reportCode: string;
    reportName: string;
    description?: string;
    reportMode: ReportMode;
    ownerUserId: string;
    createdBy: string;
    isRestricted?: boolean;
  }
): Promise<{ reportId: string; versionId: string }> {
  const { uuid: reportId, raw: reportRaw } = newUuidRaw();
  const { uuid: versionId, raw: versionRaw } = newUuidRaw();
  const ownerRaw = uuidToRaw(input.ownerUserId);
  const restrictedFlag = input.isRestricted === false ? "N" : "Y";

  await conn.execute(
    `INSERT INTO DZ_REPORTS (REPORT_ID, REPORT_CODE, REPORT_NAME, DESCRIPTION, OWNER_USER_ID, IS_RESTRICTED, CREATED_BY)
     VALUES (:1, :2, :3, :4, :5, :6, :7)`,
    [reportRaw, input.reportCode.toUpperCase(), input.reportName, input.description ?? null, ownerRaw, restrictedFlag, input.createdBy]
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
  // Lock parent report row first so concurrent deletes cannot race past last-grant protection
  await conn.execute(`SELECT REPORT_ID FROM DZ_REPORTS WHERE REPORT_ID = :1 FOR UPDATE`, [uuidToRaw(reportId)]);
  const meta = await getReportAccessMeta(conn, reportId);
  if (meta?.isRestricted) {
    const countRes = await conn.execute<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT
       FROM DZ_REPORT_PERMISSIONS
       WHERE REPORT_ID = :1
         AND PERMISSION_ID <> :2`,
      [uuidToRaw(reportId), uuidToRaw(permissionId)]
    );
    const remaining = Number(countRes.rows?.[0]?.CNT ?? 0);
    if (remaining === 0) {
      throw new AppError(
        "CONFLICT",
        "LAST_PERMISSION_PROTECTED",
        "Cannot remove the last access grant from a restricted report. Add another grant or mark the report unrestricted first.",
        409
      );
    }
  }
  await conn.execute(
    `DELETE FROM DZ_REPORT_PERMISSIONS WHERE REPORT_ID = :1 AND PERMISSION_ID = :2`,
    [uuidToRaw(reportId), uuidToRaw(permissionId)]
  );
}

/**
 * Filter a list of reports so non-admin users only see reports they own,
 * open unrestricted reports (IS_RESTRICTED = 'N' with zero grants),
 * or reports granting CAN_RUN='Y' / CAN_EDIT='Y' to the user or one of their roles.
 * Restricted reports (IS_RESTRICTED = 'Y' or omitted) with zero grants fail closed.
 */
export async function filterVisibleReportsForUser<
  T extends { reportId: string; isRestricted?: boolean; ownerUserId?: string }
>(
  conn: oracledb.Connection,
  reports: T[],
  actor: { userId: string; roleIds: string[]; isAdmin: boolean }
): Promise<T[]> {
  if (actor.isAdmin || reports.length === 0) return reports;

  const rows: Array<{
    REPORT_ID: Buffer;
    GRANTEE_TYPE: "ROLE" | "USER";
    GRANTEE_ID: Buffer;
    CAN_RUN: string;
    CAN_EDIT?: string;
  }> = [];
  for (let offset = 0; offset < reports.length; offset += 900) {
    const chunk = reports.slice(offset, offset + 900);
    const placeholders = chunk.map((_, i) => `:${i + 1}`).join(",");
    const res = await conn.execute<{
      REPORT_ID: Buffer;
      GRANTEE_TYPE: "ROLE" | "USER";
      GRANTEE_ID: Buffer;
      CAN_RUN: string;
      CAN_EDIT?: string;
    }>(
      `SELECT REPORT_ID, GRANTEE_TYPE, GRANTEE_ID, CAN_RUN, CAN_EDIT
       FROM DZ_REPORT_PERMISSIONS
       WHERE REPORT_ID IN (${placeholders})`,
      chunk.map((r) => uuidToRaw(r.reportId))
    );
    rows.push(...(res.rows ?? []));
  }

  const byReport = new Map<
    string,
    Array<{ granteeType: "ROLE" | "USER"; granteeId: string; canRun: boolean; canEdit: boolean }>
  >();
  for (const row of rows) {
    const rId = rawToUuid(row.REPORT_ID);
    const arr = byReport.get(rId) ?? [];
    arr.push({
      granteeType: row.GRANTEE_TYPE,
      granteeId: rawToUuid(row.GRANTEE_ID),
      canRun: row.CAN_RUN === "Y",
      canEdit: row.CAN_EDIT === "Y",
    });
    byReport.set(rId, arr);
  }

  return reports.filter((r) => {
    if (r.ownerUserId && r.ownerUserId === actor.userId) return true;
    const grants = byReport.get(r.reportId);
    if (!grants || grants.length === 0) {
      return r.isRestricted === false;
    }
    return grants.some(
      (g) =>
        (g.canRun || g.canEdit) &&
        ((g.granteeType === "USER" && g.granteeId === actor.userId) ||
          (g.granteeType === "ROLE" && actor.roleIds.includes(g.granteeId)))
    );
  });
}

export interface ReportSettings {
  reportId: string;
  allowedExports: ExportFormat[];
  allowedVisualizations: VisualizationType[];
  isRestricted: boolean;
}

export async function getReportSettings(
  conn: oracledb.Connection,
  reportId: string
): Promise<ReportSettings> {
  const res = await conn.execute<{
    ALLOWED_EXPORTS: string | null;
    ALLOWED_VISUALIZATIONS: string | null;
    IS_RESTRICTED?: string | null;
  }>(
    `SELECT ALLOWED_EXPORTS, ALLOWED_VISUALIZATIONS, IS_RESTRICTED
     FROM DZ_REPORTS
     WHERE REPORT_ID = :1`,
    [uuidToRaw(reportId)]
  );
  const row = res.rows?.[0];
  return {
    reportId,
    allowedExports: parseAllowedExports(row?.ALLOWED_EXPORTS),
    allowedVisualizations: parseAllowedVisualizations(row?.ALLOWED_VISUALIZATIONS),
    isRestricted: row?.IS_RESTRICTED !== "N",
  };
}

export async function updateReportSettings(
  conn: oracledb.Connection,
  input: {
    reportId: string;
    allowedExports: readonly string[];
    allowedVisualizations: readonly string[];
    isRestricted?: boolean;
  }
): Promise<ReportSettings> {
  const exportsVal = serializeAllowedExports(input.allowedExports);
  const vizVal = serializeAllowedVisualizations(input.allowedVisualizations);
  const restrictedBind =
    typeof input.isRestricted === "boolean" ? (input.isRestricted ? "Y" : "N") : null;
  await conn.execute(
    `UPDATE DZ_REPORTS
     SET ALLOWED_EXPORTS = :1,
         ALLOWED_VISUALIZATIONS = :2,
         IS_RESTRICTED = COALESCE(:3, IS_RESTRICTED),
         UPDATED_AT = SYSTIMESTAMP
     WHERE REPORT_ID = :4`,
    [exportsVal, vizVal, restrictedBind, uuidToRaw(input.reportId)]
  );
  const latest = await getReportSettings(conn, input.reportId);
  return {
    reportId: input.reportId,
    allowedExports: parseAllowedExports(exportsVal),
    allowedVisualizations: parseAllowedVisualizations(vizVal),
    isRestricted:
      typeof input.isRestricted === "boolean" ? input.isRestricted : latest.isRestricted,
  };
}
