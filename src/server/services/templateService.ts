import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import type { CompatibilityIssue, CompatibilityStatus } from "../domain/versioning/compatibility.js";
import type { FilterGroup } from "../domain/filters/filterTree.js";
import type { SortSpec } from "../domain/compiler/compiler.js";
import { parseDiagnostics } from "./compatibilityService.js";
import * as reportRepo from "../repositories/reportRepo.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";

export interface SavedTemplateSummary {
  templateId: string;
  reportId: string;
  reportName: string;
  reportCode: string;
  versionId: string;
  templateName: string;
  description: string | null;
  compatibilityStatus: CompatibilityStatus;
  diagnostics: CompatibilityIssue[];
  updatedAt: string;
}

export interface SaveTemplateInput {
  reportId: string;
  userId: string;
  templateName: string;
  description?: string;
  selectedColumns: string[];
  filterTree: FilterGroup | null;
  sorts: SortSpec[];
  parameters: Record<string, unknown>;
  actor?: { roleIds?: string[]; isAdmin?: boolean };
}

export async function saveTemplate(
  conn: oracledb.Connection,
  input: SaveTemplateInput
): Promise<string> {
  const name = input.templateName.trim();
  if (!name) {
    throw validationError("Template name is required");
  }
  if (name.length > 120) {
    throw validationError("Template name cannot exceed 120 characters");
  }
  if (input.description && input.description.trim().length > 500) {
    throw validationError("Template description cannot exceed 500 characters");
  }

  const isAdmin = Boolean(input.actor?.isAdmin);
  const roleIds = input.actor?.roleIds ?? (isAdmin ? [] : await getUserEffectiveRoleIds(conn, input.userId));
  await authorizeReportAccess(
    conn,
    {
      reportId: input.reportId,
      userId: input.userId,
      roleIds,
      isAdmin,
      requiredGrant: "canRun",
    },
    []
  );

  const rptRes = await conn.execute<{ CURRENT_VERSION_ID: Buffer | null }>(
    `SELECT r.CURRENT_VERSION_ID
     FROM DZ_REPORTS r
     JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = r.CURRENT_VERSION_ID
     WHERE r.REPORT_ID = :1 AND r.IS_ARCHIVED = 'N' AND rv.STATUS = 'PUBLISHED'`,
    [uuidToRaw(input.reportId)]
  );
  const currentVersion = rptRes.rows?.[0]?.CURRENT_VERSION_ID;
  if (!currentVersion) {
    throw notFoundError("Published report not found");
  }

  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_REPORT_TEMPLATES (
       TEMPLATE_ID, REPORT_ID, VERSION_ID, USER_ID, TEMPLATE_NAME, DESCRIPTION,
       PARAMETERS_JSON, FILTER_TREE_JSON, SORTS_JSON, SELECTED_COLUMNS_JSON,
       COMPATIBILITY_STATUS, DIAGNOSTICS_JSON, LAST_CHECKED_AT
     ) VALUES (
       :1, :2, :3, :4, :5, :6,
       :7, :8, :9, :10,
       'VALID', '[]', SYSTIMESTAMP
     )`,
    [
      raw,
      uuidToRaw(input.reportId),
      currentVersion,
      uuidToRaw(input.userId),
      name,
      input.description?.trim() || null,
      JSON.stringify(input.parameters ?? {}),
      JSON.stringify(input.filterTree ?? null),
      JSON.stringify(input.sorts ?? []),
      JSON.stringify(input.selectedColumns ?? []),
    ]
  );
  await conn.commit();
  return uuid;
}

export async function listUserTemplates(
  conn: oracledb.Connection,
  userId: string,
  actor?: { roleIds?: string[]; isAdmin?: boolean }
): Promise<SavedTemplateSummary[]> {
  const res = await conn.execute<{
    TEMPLATE_ID: Buffer;
    REPORT_ID: Buffer;
    REPORT_NAME: string;
    REPORT_CODE: string;
    IS_RESTRICTED?: string;
    OWNER_USER_ID?: Buffer;
    VERSION_ID: Buffer;
    TEMPLATE_NAME: string;
    DESCRIPTION: string | null;
    COMPATIBILITY_STATUS: CompatibilityStatus;
    DIAGNOSTICS_JSON: string | null;
    UPDATED_AT: Date;
  }>(
    `SELECT t.TEMPLATE_ID, t.REPORT_ID, r.REPORT_NAME, r.REPORT_CODE,
            r.IS_RESTRICTED, r.OWNER_USER_ID,
            t.VERSION_ID, t.TEMPLATE_NAME, t.DESCRIPTION,
            t.COMPATIBILITY_STATUS, t.DIAGNOSTICS_JSON, t.UPDATED_AT
     FROM DZ_REPORT_TEMPLATES t
     JOIN DZ_REPORTS r ON r.REPORT_ID = t.REPORT_ID
     WHERE t.USER_ID = :1
       AND r.IS_ARCHIVED = 'N'
     ORDER BY t.UPDATED_AT DESC`,
    [uuidToRaw(userId)]
  );

  const items = (res.rows ?? []).map((row) => ({
    templateId: rawToUuid(row.TEMPLATE_ID),
    reportId: rawToUuid(row.REPORT_ID),
    reportName: row.REPORT_NAME,
    reportCode: row.REPORT_CODE,
    isRestricted: row.IS_RESTRICTED !== "N",
    ownerUserId: row.OWNER_USER_ID ? rawToUuid(row.OWNER_USER_ID) : undefined,
    versionId: rawToUuid(row.VERSION_ID),
    templateName: row.TEMPLATE_NAME,
    description: row.DESCRIPTION,
    compatibilityStatus: row.COMPATIBILITY_STATUS,
    diagnostics: parseDiagnostics(row.DIAGNOSTICS_JSON),
    updatedAt: formatDateTime(row.UPDATED_AT),
  }));

  const isAdmin = Boolean(actor?.isAdmin);
  if (isAdmin || items.length === 0) {
    return items.map(({ isRestricted: _r, ownerUserId: _o, ...rest }) => rest);
  }
  const roleIds = actor?.roleIds ?? (await getUserEffectiveRoleIds(conn, userId));
  const visible = await reportRepo.filterVisibleReportsForUser(conn, items, {
    userId,
    roleIds,
    isAdmin: false,
  });
  return visible.map(({ isRestricted: _r, ownerUserId: _o, ...rest }) => rest);
}

export async function deleteTemplate(
  conn: oracledb.Connection,
  templateId: string,
  userId: string
): Promise<void> {
  const res = await conn.execute(
    `DELETE FROM DZ_REPORT_TEMPLATES WHERE TEMPLATE_ID = :1 AND USER_ID = :2`,
    [uuidToRaw(templateId), uuidToRaw(userId)]
  );
  if ((res.rowsAffected ?? 0) === 0) {
    throw notFoundError("Saved template not found");
  }
  await conn.commit();
}

export async function toggleFavorite(
  conn: oracledb.Connection,
  reportId: string,
  userId: string,
  actor?: { roleIds?: string[]; isAdmin?: boolean }
): Promise<boolean> {
  const isAdmin = Boolean(actor?.isAdmin);
  const roleIds = actor?.roleIds ?? (isAdmin ? [] : await getUserEffectiveRoleIds(conn, userId));
  await authorizeReportAccess(
    conn,
    {
      reportId,
      userId,
      roleIds,
      isAdmin,
      requiredGrant: "canRun",
    },
    []
  );

  const rRaw = uuidToRaw(reportId);
  const uRaw = uuidToRaw(userId);
  const existing = await conn.execute<{ FAVORITE_ID: Buffer }>(
    `SELECT FAVORITE_ID FROM DZ_REPORT_FAVORITES WHERE REPORT_ID = :1 AND USER_ID = :2`,
    [rRaw, uRaw]
  );

  if (existing.rows && existing.rows.length > 0) {
    await conn.execute(`DELETE FROM DZ_REPORT_FAVORITES WHERE REPORT_ID = :1 AND USER_ID = :2`, [rRaw, uRaw]);
    await conn.commit();
    return false;
  }

  const { raw } = newUuidRaw();
  try {
    await conn.execute(
      `INSERT INTO DZ_REPORT_FAVORITES (FAVORITE_ID, REPORT_ID, USER_ID) VALUES (:1, :2, :3)`,
      [raw, rRaw, uRaw]
    );
    await conn.commit();
  } catch (err) {
    if ((err as { errorNum?: number })?.errorNum !== 1) throw err;
  }
  return true;
}

export async function isReportFavorited(
  conn: oracledb.Connection,
  reportId: string,
  userId: string
): Promise<boolean> {
  const res = await conn.execute<{ CNT: number }>(
    `SELECT COUNT(*) AS CNT FROM DZ_REPORT_FAVORITES WHERE REPORT_ID = :1 AND USER_ID = :2`,
    [uuidToRaw(reportId), uuidToRaw(userId)]
  );
  return (res.rows?.[0]?.CNT ?? 0) > 0;
}

export interface UserExecutionHistoryRow {
  executionId: string;
  reportId: string;
  reportName: string;
  reportCode: string;
  versionNumber: number;
  status: string;
  rowCount: number | null;
  elapsedMs: number | null;
  isTruncated: boolean;
  errorMessage: string | null;
  createdAt: string;
}

export async function listUserExecutions(
  conn: oracledb.Connection,
  userId: string,
  limit = 50
): Promise<UserExecutionHistoryRow[]> {
  const res = await conn.execute<{
    EXECUTION_ID: Buffer;
    REPORT_ID: Buffer;
    REPORT_NAME: string;
    REPORT_CODE: string;
    VERSION_NUMBER: number;
    STATUS: string;
    ROW_COUNT: number | null;
    ELAPSED_MS: number | null;
    IS_TRUNCATED: string;
    ERROR_MESSAGE: string | null;
    CREATED_AT: Date;
  }>(
    `SELECT e.EXECUTION_ID, e.REPORT_ID, r.REPORT_NAME, r.REPORT_CODE,
            rv.VERSION_NUMBER, e.STATUS, e.ROW_COUNT, e.ELAPSED_MS,
            e.IS_TRUNCATED, e.ERROR_MESSAGE, e.CREATED_AT
     FROM DZ_REPORT_EXECUTIONS e
     JOIN DZ_REPORTS r ON r.REPORT_ID = e.REPORT_ID
     JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = e.VERSION_ID
     WHERE e.EXECUTED_BY = :1
     ORDER BY e.CREATED_AT DESC
     FETCH FIRST :2 ROWS ONLY`,
    [uuidToRaw(userId), limit]
  );

  return (res.rows ?? []).map((row) => ({
    executionId: rawToUuid(row.EXECUTION_ID),
    reportId: rawToUuid(row.REPORT_ID),
    reportName: row.REPORT_NAME,
    reportCode: row.REPORT_CODE,
    versionNumber: row.VERSION_NUMBER,
    status: row.STATUS,
    rowCount: row.ROW_COUNT,
    elapsedMs: row.ELAPSED_MS,
    isTruncated: row.IS_TRUNCATED === "Y",
    errorMessage: row.ERROR_MESSAGE,
    createdAt: formatDateTime(row.CREATED_AT),
  }));
}
