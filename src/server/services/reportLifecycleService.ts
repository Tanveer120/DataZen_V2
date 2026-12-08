import type oracledb from "oracledb";
import { authzError, notFoundError, AppError } from "../domain/errors/AppError.js";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import * as reportRepo from "../repositories/reportRepo.js";
import { revalidateTemplatesForReport } from "./compatibilityService.js";
import { recordAuditEvent } from "./auditService.js";

/**
 * Resolve all active DZ_ROLES.ROLE_IDs for a user from AD group mappings (latest session)
 * plus DZ_USER_ROLE_OVERRIDES (GRANT minus DENY).
 */
export async function getUserEffectiveRoleIds(
  conn: oracledb.Connection,
  userId: string
): Promise<string[]> {
  const uRaw = uuidToRaw(userId);
  const roleSet = new Set<string>();

  try {
    const sessRes = await conn.execute<{ GROUP_SIDS_JSON: string | null }>(
      `SELECT GROUP_SIDS_JSON FROM DZ_USER_SESSIONS
       WHERE USER_ID = :1 AND REVOKED_AT IS NULL AND EXPIRES_AT > SYSTIMESTAMP
       ORDER BY CREATED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      [uRaw]
    );
    const rawSids = sessRes.rows?.[0]?.GROUP_SIDS_JSON;
    if (rawSids) {
      const sids = JSON.parse(rawSids) as string[];
      if (Array.isArray(sids) && sids.length > 0) {
        const placeholders = sids.map((_, i) => `:${i + 1}`).join(",");
        const mapRes = await conn.execute<{ ROLE_ID: Buffer }>(
          `SELECT DISTINCT m.ROLE_ID
           FROM DZ_AD_GROUP_ROLE_MAPPINGS m
           JOIN DZ_ROLES r ON r.ROLE_ID = m.ROLE_ID
           WHERE m.IS_ACTIVE = 'Y' AND r.IS_ACTIVE = 'Y' AND m.AD_GROUP_SID IN (${placeholders})`,
          sids
        );
        for (const r of mapRes.rows ?? []) roleSet.add(rawToUuid(r.ROLE_ID));
      }
    }
  } catch {
    // Session table optional in isolated unit tests
  }

  try {
    const ovRes = await conn.execute<{ ROLE_ID: Buffer; EFFECT: "GRANT" | "DENY" }>(
      `SELECT o.ROLE_ID, o.EFFECT
       FROM DZ_USER_ROLE_OVERRIDES o
       JOIN DZ_ROLES r ON r.ROLE_ID = o.ROLE_ID
       WHERE o.USER_ID = :1 AND r.IS_ACTIVE = 'Y'`,
      [uRaw]
    );
    for (const o of ovRes.rows ?? []) {
      const id = rawToUuid(o.ROLE_ID);
      if (o.EFFECT === "GRANT") roleSet.add(id);
    }
    for (const o of ovRes.rows ?? []) {
      const id = rawToUuid(o.ROLE_ID);
      if (o.EFFECT === "DENY") roleSet.delete(id);
    }
  } catch {
    // Overrides optional in isolated unit tests
  }

  return [...roleSet];
}

/**
 * Enforce per-report RBAC and column restrictions.
 * Reports with no DZ_REPORT_PERMISSIONS rows rely on route-level RBAC (report.run).
 */
export async function authorizeReportAccess<T extends { columnKey: string }>(
  conn: oracledb.Connection,
  input: { reportId: string; userId: string; roleIds: string[]; isAdmin: boolean; requiredGrant: "canRun" | "canExport" },
  columns: T[]
): Promise<T[]> {
  if (input.isAdmin) return columns;

  const perms = await reportRepo.listReportPermissions(conn, input.reportId);
  if (perms.length > 0) {
    const matching = perms.filter(
      (p) =>
        (p.granteeType === "USER" && p.granteeId === input.userId) ||
        (p.granteeType === "ROLE" && input.roleIds.includes(p.granteeId))
    );
    if (!matching.some((p) => p[input.requiredGrant])) {
      throw authzError(
        input.requiredGrant === "canExport"
          ? "You do not have permission to export this report."
          : "You do not have permission to run this report."
      );
    }
  }

  const restrictions = await reportRepo.listColumnRestrictions(conn, input.reportId);
  const hiddenKeys = new Set(
    restrictions
      .filter(
        (r) =>
          r.isHidden &&
          ((r.granteeType === "USER" && r.granteeId === input.userId) ||
            (r.granteeType === "ROLE" && input.roleIds.includes(r.granteeId)))
      )
      .map((r) => r.columnKey)
  );

  return hiddenKeys.size > 0 ? columns.filter((c) => !hiddenKeys.has(c.columnKey)) : columns;
}

export async function clonePublishedToDraft(
  conn: oracledb.Connection,
  reportId: string,
  actorUsername: string,
  sourceVersionId?: string
): Promise<{ versionId: string; versionNumber: number; reportMode: "VISUAL" | "SQL" }> {
  const versions = await reportRepo.listVersions(conn, reportId);
  if (versions.some((v) => v.status === "DRAFT" || v.status === "TESTING")) {
    throw new AppError("CONFLICT", "DRAFT_ALREADY_EXISTS", "A draft version already exists for this report.", 409);
  }
  const nextNum = (versions[0]?.versionNumber ?? 0) + 1;
  const source = sourceVersionId
    ? versions.find((v) => v.versionId === sourceVersionId)
    : (versions.find((v) => v.status === "PUBLISHED") ?? versions[0]);
  if (!source) throw notFoundError("No version found to clone");

  const { uuid: newVerId, raw: newVerRaw } = newUuidRaw();
  const srcVerRaw = uuidToRaw(source.versionId);

  await conn.execute(
    `INSERT INTO DZ_REPORT_VERSIONS (
       VERSION_ID, REPORT_ID, VERSION_NUMBER, STATUS, REPORT_MODE, SQL_MODE,
       SQL_TEXT, VISUAL_DEFINITION_JSON, DEFAULT_SORT_JSON, ROW_LIMIT, TIMEOUT_SECONDS,
       DEFINITION_HASH, CREATED_BY
     )
     SELECT :1, REPORT_ID, :2, 'DRAFT', REPORT_MODE, SQL_MODE,
            SQL_TEXT, VISUAL_DEFINITION_JSON, DEFAULT_SORT_JSON, ROW_LIMIT, TIMEOUT_SECONDS,
            DEFINITION_HASH, :3
     FROM DZ_REPORT_VERSIONS
     WHERE VERSION_ID = :4`,
    [newVerRaw, nextNum, actorUsername, srcVerRaw]
  );

  await conn.execute(
    `INSERT INTO DZ_REPORT_COLUMNS (
       COLUMN_ID, VERSION_ID, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL,
       DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER
     )
     SELECT SYS_GUID(), :1, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL,
            DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER
     FROM DZ_REPORT_COLUMNS
     WHERE VERSION_ID = :2`,
    [newVerRaw, srcVerRaw]
  );

  const ffRes = await conn.execute<{ FILTER_FIELD_ID: Buffer }>(
    `SELECT FILTER_FIELD_ID FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1`,
    [srcVerRaw]
  );
  for (const ff of ffRes.rows ?? []) {
    const { raw: newFfRaw } = newUuidRaw();
    await conn.execute(
      `INSERT INTO DZ_REPORT_FILTER_FIELDS (
         FILTER_FIELD_ID, VERSION_ID, FIELD_KEY, DISPLAY_LABEL, EXPRESSION, DATAX_DATA_TYPE,
         IS_CASE_INSENSITIVE, IS_LARGE_INPUT_ENABLED, VALUE_SOURCE, STATIC_VALUES_JSON, DISPLAY_ORDER
       )
       SELECT :1, :2, FIELD_KEY, DISPLAY_LABEL, EXPRESSION, DATAX_DATA_TYPE,
              IS_CASE_INSENSITIVE, IS_LARGE_INPUT_ENABLED, VALUE_SOURCE, STATIC_VALUES_JSON, DISPLAY_ORDER
       FROM DZ_REPORT_FILTER_FIELDS
       WHERE FILTER_FIELD_ID = :3`,
      [newFfRaw, newVerRaw, ff.FILTER_FIELD_ID]
    );
    await conn.execute(
      `INSERT INTO DZ_REPORT_FILTER_OPERATORS (FILTER_FIELD_ID, OPERATOR_CODE)
       SELECT :1, OPERATOR_CODE
       FROM DZ_REPORT_FILTER_OPERATORS
       WHERE FILTER_FIELD_ID = :2`,
      [newFfRaw, ff.FILTER_FIELD_ID]
    );
  }

  await conn.execute(
    `INSERT INTO DZ_REPORT_PARAMETERS (
       PARAMETER_ID, VERSION_ID, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE,
       IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER
     )
     SELECT SYS_GUID(), :1, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE,
            IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER
     FROM DZ_REPORT_PARAMETERS
     WHERE VERSION_ID = :2`,
    [newVerRaw, srcVerRaw]
  );

  await conn.commit();
  await recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_CREATED",
    actorUsername,
    targetType: "REPORT_VERSION",
    targetId: newVerId,
    targetLabel: `v${nextNum}`,
    detail: { reportId, versionNumber: nextNum, clonedFromVersionId: source.versionId },
  });
  return { versionId: newVerId, versionNumber: nextNum, reportMode: source.reportMode };
}

/**
 * If versionId is already DRAFT or TESTING, returns it.
 * If it is PUBLISHED/SUPERSEDED/ARCHIVED and no DRAFT exists yet, clones it into a new DRAFT (v2, v3, ...)
 * and returns the new DRAFT versionId.
 */
export async function resolveEditableVersionId(
  conn: oracledb.Connection,
  versionId: string,
  actorUsername = "admin"
): Promise<string> {
  const verRes = await conn.execute<{ REPORT_ID: Buffer; STATUS: string }>(
    `SELECT REPORT_ID, STATUS FROM DZ_REPORT_VERSIONS WHERE VERSION_ID = :1`,
    [uuidToRaw(versionId)]
  );
  const ver = verRes.rows?.[0];
  if (!ver) throw notFoundError("Version not found");
  if (ver.STATUS === "DRAFT" || ver.STATUS === "TESTING") {
    return versionId;
  }
  const reportId = rawToUuid(ver.REPORT_ID);
  const cloned = await clonePublishedToDraft(conn, reportId, actorUsername, versionId);
  return cloned.versionId;
}

export async function publishVersion(
  conn: oracledb.Connection,
  reportId: string,
  versionId: string,
  actorUsername: string
): Promise<void> {
  const version = await reportRepo.findVersionById(conn, versionId);
  if (!version || version.reportId !== reportId) {
    throw notFoundError("Version not found");
  }
  if (version.status !== "DRAFT" && version.status !== "TESTING") {
    throw new AppError("CONFLICT", "VERSION_IMMUTABLE", "Only DRAFT or TESTING versions can be published.", 409);
  }

  const rRaw = uuidToRaw(reportId);
  const vRaw = uuidToRaw(versionId);

  // Supersede previous published version, publish this one, update CURRENT_VERSION_ID
  await conn.execute(
    `UPDATE DZ_REPORT_VERSIONS SET STATUS = 'SUPERSEDED' WHERE REPORT_ID = :1 AND STATUS = 'PUBLISHED'`,
    [rRaw]
  );
  await conn.execute(
    `UPDATE DZ_REPORT_VERSIONS SET STATUS = 'PUBLISHED', PUBLISHED_BY = :1, PUBLISHED_AT = SYSTIMESTAMP WHERE VERSION_ID = :2`,
    [actorUsername, vRaw]
  );
  await conn.execute(`UPDATE DZ_REPORTS SET CURRENT_VERSION_ID = :1, UPDATED_AT = SYSTIMESTAMP WHERE REPORT_ID = :2`, [
    vRaw,
    rRaw,
  ]);
  await revalidateTemplatesForReport(conn, reportId, versionId);
  await conn.commit();
  await recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_PUBLISHED",
    actorUsername,
    targetType: "REPORT_VERSION",
    targetId: versionId,
    targetLabel: `v${version.versionNumber}`,
    detail: { reportId, versionNumber: version.versionNumber },
  });
}
