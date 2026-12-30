import "dotenv/config";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type oracledb from "oracledb";
import { closePool, withConnection } from "../../src/server/db/pool.js";
import { newUuidRaw, uuidToRaw } from "../../src/server/db/raw.js";
import { validateAdminSql } from "../../src/server/domain/sqlmode/validator.js";

function isMissingTableError(err: unknown): boolean {
  return (err as { errorNum?: number } | null)?.errorNum === 942;
}

export interface MigrationSummary {
  usersMapped: number;
  dataSourcesMigrated: number;
  dataSourceColumnsMigrated: number;
  categoriesMigrated: number;
  reportsMigrated: number;
  versionsMigrated: number;
  reportColumnsMigrated: number;
  filterFieldsMigrated: number;
  filterOperatorsMigrated: number;
  parametersMigrated: number;
  permissionsMigrated: number;
  columnRestrictionsMigrated: number;
  templatesMigrated: number;
  favoritesMigrated: number;
}

/**
 * Idempotent v1 (RPTAPP) -> v2 (DZAPP) cutover migration.
 * Re-keys users, data sources, categories, reports, versions, columns, filters,
 * operators, parameters, permissions, restrictions, templates, and favorites.
 * NEVER copies password hashes from v1 USERS.
 */
export async function migrateFromV1(
  conn: oracledb.Connection,
  v1Schema = process.env.V1_SCHEMA ?? "RPTAPP"
): Promise<MigrationSummary> {
  if (!/^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(v1Schema.trim())) {
    throw new Error(`Invalid V1_SCHEMA identifier: ${v1Schema}`);
  }
  const s = v1Schema.trim().toUpperCase();
  const summary: MigrationSummary = {
    usersMapped: 0,
    dataSourcesMigrated: 0,
    dataSourceColumnsMigrated: 0,
    categoriesMigrated: 0,
    reportsMigrated: 0,
    versionsMigrated: 0,
    reportColumnsMigrated: 0,
    filterFieldsMigrated: 0,
    filterOperatorsMigrated: 0,
    parametersMigrated: 0,
    permissionsMigrated: 0,
    columnRestrictionsMigrated: 0,
    templatesMigrated: 0,
    favoritesMigrated: 0,
  };

  try {
  // 1. Map v1 USER_ID -> v2 DZ_USERS.USER_ID by case-insensitive sAMAccountName (never copy password hashes)
  const v1Users = await conn.execute<{
    USER_ID: number;
    USERNAME: string;
    DISPLAY_NAME: string | null;
    EMAIL: string | null;
    IS_ACTIVE?: string | null;
  }>(`SELECT USER_ID, USERNAME, DISPLAY_NAME, EMAIL, IS_ACTIVE FROM ${s}.USERS`);
  const userIdMap = new Map<number, Buffer>();

  for (const u of v1Users.rows ?? []) {
    const existing = await conn.execute<{ USER_ID: Buffer }>(
      `SELECT USER_ID FROM DZ_USERS WHERE UPPER(SAM_ACCOUNT_NAME) = UPPER(:1)`,
      [u.USERNAME]
    );
    if (existing.rows && existing.rows.length > 0) {
      userIdMap.set(u.USER_ID, existing.rows[0]!.USER_ID);
    } else {
      const { uuid, raw } = newUuidRaw();
      const sam = u.USERNAME.toLowerCase();
      const isInactive = u.IS_ACTIVE === "N" || u.IS_ACTIVE === "0";
      const appEnabled = isInactive ? "N" : "Y";
      await conn.execute(
        `INSERT INTO DZ_USERS
         (USER_ID, AD_OBJECT_GUID, AD_OBJECT_SID, AD_DISTINGUISHED_NAME, SAM_ACCOUNT_NAME, DISPLAY_NAME, EMAIL, APP_ENABLED, AUTH_SOURCE)
         VALUES (:1, :2, :3, :4, :5, :6, :7, :8, 'AD')`,
        [raw, uuid, `V1-PENDING-${uuid}`, `CN=${sam},OU=V1_MIGRATED`, sam, u.DISPLAY_NAME ?? u.USERNAME, u.EMAIL, appEnabled]
      );
      userIdMap.set(u.USER_ID, raw);
    }
    summary.usersMapped += 1;
  }

  // Map v1 ROLE_ID -> v2 DZ_ROLES.ROLE_ID by ROLE_CODE
  const roleIdMap = new Map<number, Buffer>();
  try {
    const v1Roles = await conn.execute<{ ROLE_ID: number; ROLE_CODE: string }>(
      `SELECT ROLE_ID, ROLE_CODE FROM ${s}.ROLES`
    );
    for (const r of v1Roles.rows ?? []) {
      const target = await conn.execute<{ ROLE_ID: Buffer }>(
        `SELECT ROLE_ID FROM DZ_ROLES WHERE UPPER(ROLE_CODE) = UPPER(:1)`,
        [r.ROLE_CODE]
      );
      if (target.rows && target.rows.length > 0) {
        roleIdMap.set(r.ROLE_ID, target.rows[0]!.ROLE_ID);
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  const adminRes = await conn.execute<{ USER_ID: Buffer }>(
    `SELECT USER_ID FROM DZ_USERS ORDER BY CREATED_AT ASC FETCH FIRST 1 ROWS ONLY`
  );
  const fallbackOwnerRaw = adminRes.rows?.[0]?.USER_ID ?? uuidToRaw("00000000-0000-0000-0000-000000000001");

  // 2. Data Sources + Columns
  try {
    const v1Sources = await conn.execute<{
      SOURCE_ID: number;
      ORACLE_OWNER: string;
      ORACLE_NAME: string;
      OBJECT_TYPE: string;
      DISPLAY_NAME: string | null;
      DESCRIPTION: string | null;
      IS_ACTIVE: string;
    }>(
      `SELECT SOURCE_ID, ORACLE_OWNER, ORACLE_NAME, OBJECT_TYPE, DISPLAY_NAME, DESCRIPTION, IS_ACTIVE FROM ${s}.DATA_SOURCES`
    );
    const sourceIdMap = new Map<number, Buffer>();
    for (const ds of v1Sources.rows ?? []) {
      const existing = await conn.execute<{ SOURCE_ID: Buffer }>(
        `SELECT SOURCE_ID FROM DZ_DATA_SOURCES WHERE UPPER(ORACLE_OWNER) = UPPER(:1) AND UPPER(ORACLE_NAME) = UPPER(:2)`,
        [ds.ORACLE_OWNER, ds.ORACLE_NAME]
      );
      if (existing.rows && existing.rows.length > 0) {
        sourceIdMap.set(ds.SOURCE_ID, existing.rows[0]!.SOURCE_ID);
      } else {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_DATA_SOURCES (SOURCE_ID, ORACLE_OWNER, ORACLE_NAME, OBJECT_TYPE, DISPLAY_NAME, DESCRIPTION, IS_ACTIVE, CREATED_BY)
           VALUES (:1, :2, :3, :4, :5, :6, :7, 'v1-cutover')`,
          [
            raw,
            ds.ORACLE_OWNER.toUpperCase(),
            ds.ORACLE_NAME.toUpperCase(),
            ds.OBJECT_TYPE,
            ds.DISPLAY_NAME ?? ds.ORACLE_NAME,
            ds.DESCRIPTION,
            ds.IS_ACTIVE === "Y" ? "Y" : "N",
          ]
        );
        sourceIdMap.set(ds.SOURCE_ID, raw);
        summary.dataSourcesMigrated += 1;
      }
    }

    const v1DsCols = await conn.execute<{
      SOURCE_ID: number;
      COLUMN_NAME: string;
      ORDINAL_POSITION: number;
      ORACLE_DATA_TYPE: string;
      DATAX_DATA_TYPE: string;
      DATA_LENGTH: number | null;
      DATA_PRECISION: number | null;
      DATA_SCALE: number | null;
      IS_NULLABLE: string;
    }>(
      `SELECT SOURCE_ID, COLUMN_NAME, ORDINAL_POSITION, ORACLE_DATA_TYPE, DATAX_DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, IS_NULLABLE
       FROM ${s}.DATA_SOURCE_COLUMNS`
    );
    for (const col of v1DsCols.rows ?? []) {
      const dsRaw = sourceIdMap.get(col.SOURCE_ID);
      if (!dsRaw) continue;
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_DATA_SOURCE_COLUMNS WHERE SOURCE_ID = :1 AND COLUMN_NAME = :2`,
        [dsRaw, col.COLUMN_NAME]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_DATA_SOURCE_COLUMNS
           (DS_COLUMN_ID, SOURCE_ID, COLUMN_NAME, ORACLE_DATA_TYPE, DATAX_DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, IS_NULLABLE, COLUMN_ORDER)
           VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10)`,
          [
            raw,
            dsRaw,
            col.COLUMN_NAME,
            col.ORACLE_DATA_TYPE,
            col.DATAX_DATA_TYPE,
            col.DATA_LENGTH,
            col.DATA_PRECISION,
            col.DATA_SCALE,
            col.IS_NULLABLE === "Y" ? "Y" : "N",
            col.ORDINAL_POSITION,
          ]
        );
        summary.dataSourceColumnsMigrated += 1;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // 3. Report Categories
  const categoryIdMap = new Map<number, Buffer>();
  try {
    const v1Cats = await conn.execute<{
      CATEGORY_ID: number;
      CATEGORY_CODE: string;
      CATEGORY_NAME: string;
      DISPLAY_ORDER: number;
    }>(`SELECT CATEGORY_ID, CATEGORY_CODE, CATEGORY_NAME, DISPLAY_ORDER FROM ${s}.REPORT_CATEGORIES`);
    for (const cat of v1Cats.rows ?? []) {
      const existing = await conn.execute<{ CATEGORY_ID: Buffer }>(
        `SELECT CATEGORY_ID FROM DZ_REPORT_CATEGORIES WHERE UPPER(CATEGORY_CODE) = UPPER(:1)`,
        [cat.CATEGORY_CODE]
      );
      if (existing.rows && existing.rows.length > 0) {
        categoryIdMap.set(cat.CATEGORY_ID, existing.rows[0]!.CATEGORY_ID);
      } else {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_CATEGORIES (CATEGORY_ID, CATEGORY_CODE, CATEGORY_NAME, DISPLAY_ORDER)
           VALUES (:1, :2, :3, :4)`,
          [raw, cat.CATEGORY_CODE, cat.CATEGORY_NAME, cat.DISPLAY_ORDER]
        );
        categoryIdMap.set(cat.CATEGORY_ID, raw);
        summary.categoriesMigrated += 1;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // 4. Reports
  const v1Reports = await conn.execute<{
    REPORT_ID: number;
    REPORT_CODE: string;
    REPORT_NAME: string;
    DESCRIPTION: string | null;
    CATEGORY_ID: number | null;
    OWNER_USER_ID: number;
    IS_ARCHIVED: string;
  }>(
    `SELECT REPORT_ID, REPORT_CODE, REPORT_NAME, DESCRIPTION, CATEGORY_ID, OWNER_USER_ID, IS_ARCHIVED FROM ${s}.REPORTS`
  );

  const reportIdMap = new Map<number, Buffer>();
  for (const r of v1Reports.rows ?? []) {
    const existing = await conn.execute<{ REPORT_ID: Buffer }>(
      `SELECT REPORT_ID FROM DZ_REPORTS WHERE UPPER(REPORT_CODE) = UPPER(:1)`,
      [r.REPORT_CODE]
    );
    if (existing.rows && existing.rows.length > 0) {
      reportIdMap.set(r.REPORT_ID, existing.rows[0]!.REPORT_ID);
    } else {
      const { raw } = newUuidRaw();
      const ownerRaw = userIdMap.get(r.OWNER_USER_ID) ?? fallbackOwnerRaw;
      const catRaw = r.CATEGORY_ID != null ? (categoryIdMap.get(r.CATEGORY_ID) ?? null) : null;
      await conn.execute(
        `INSERT INTO DZ_REPORTS (REPORT_ID, REPORT_CODE, REPORT_NAME, DESCRIPTION, CATEGORY_ID, OWNER_USER_ID, IS_ARCHIVED, CREATED_BY)
         VALUES (:1, :2, :3, :4, :5, :6, :7, 'v1-cutover')`,
        [raw, r.REPORT_CODE, r.REPORT_NAME, r.DESCRIPTION, catRaw, ownerRaw, r.IS_ARCHIVED === "Y" ? "Y" : "N"]
      );
      reportIdMap.set(r.REPORT_ID, raw);
      summary.reportsMigrated += 1;
    }
  }

  // 5. Report versions
  const v1Versions = await conn.execute<{
    VERSION_ID: number;
    REPORT_ID: number;
    VERSION_NUMBER: number;
    STATUS: string;
    REPORT_MODE: string;
    SQL_MODE: string | null;
    SQL_TEXT: string | null;
    VISUAL_DEFINITION_JSON: string | null;
    DEFAULT_SORT_JSON: string | null;
    ROW_LIMIT: number | null;
    TIMEOUT_SECONDS: number | null;
  }>(
    `SELECT VERSION_ID, REPORT_ID, VERSION_NUMBER, STATUS, REPORT_MODE, SQL_MODE, SQL_TEXT, VISUAL_DEFINITION_JSON, DEFAULT_SORT_JSON, ROW_LIMIT, TIMEOUT_SECONDS
     FROM ${s}.REPORT_VERSIONS`
  );

  const versionIdMap = new Map<number, Buffer>();
  const pendingVersionPromotions: Array<{
    versionRaw: Buffer;
    reportRaw: Buffer;
    targetStatus: string;
    reportMode: string;
    sqlMode: string | null;
    sqlText: string | null;
  }> = [];

  for (const v of v1Versions.rows ?? []) {
    const rRaw = reportIdMap.get(v.REPORT_ID);
    if (!rRaw) continue;

    const existing = await conn.execute<{ VERSION_ID: Buffer }>(
      `SELECT VERSION_ID FROM DZ_REPORT_VERSIONS WHERE REPORT_ID = :1 AND VERSION_NUMBER = :2`,
      [rRaw, v.VERSION_NUMBER]
    );
    if (existing.rows && existing.rows.length > 0) {
      versionIdMap.set(v.VERSION_ID, existing.rows[0]!.VERSION_ID);
    } else {
      const { raw } = newUuidRaw();
      // Always insert initially as DRAFT so child metadata inserts satisfy V0020 immutability triggers
      await conn.execute(
        `INSERT INTO DZ_REPORT_VERSIONS
         (VERSION_ID, REPORT_ID, VERSION_NUMBER, STATUS, REPORT_MODE, SQL_MODE, SQL_TEXT, VISUAL_DEFINITION_JSON, DEFAULT_SORT_JSON, ROW_LIMIT, TIMEOUT_SECONDS, CREATED_BY)
         VALUES (:1, :2, :3, 'DRAFT', :4, :5, :6, :7, :8, :9, :10, 'v1-cutover')`,
        [
          raw,
          rRaw,
          v.VERSION_NUMBER,
          v.REPORT_MODE,
          v.SQL_MODE,
          v.SQL_TEXT,
          v.VISUAL_DEFINITION_JSON ?? null,
          v.DEFAULT_SORT_JSON ?? null,
          v.ROW_LIMIT ?? 10000,
          v.TIMEOUT_SECONDS ?? 120,
        ]
      );
      versionIdMap.set(v.VERSION_ID, raw);
      summary.versionsMigrated += 1;
      if (v.STATUS !== "DRAFT") {
        pendingVersionPromotions.push({
          versionRaw: raw,
          reportRaw: rRaw,
          targetStatus: v.STATUS,
          reportMode: v.REPORT_MODE,
          sqlMode: v.SQL_MODE,
          sqlText: v.SQL_TEXT,
        });
      }
    }
  }

  // 6. Report Columns, Filter Fields, Filter Operators, Parameters
  try {
    const v1Cols = await conn.execute<{
      VERSION_ID: number;
      COLUMN_KEY: string;
      RESULT_ALIAS: string;
      SOURCE_EXPRESSION: string;
      DISPLAY_LABEL: string;
      DATAX_DATA_TYPE: string;
      FORMAT_MASK: string | null;
      IS_SELECTABLE: string;
      IS_DEFAULT_OUTPUT: string;
      IS_SORTABLE: string;
      IS_SENSITIVE: string;
      DISPLAY_ORDER: number;
    }>(
      `SELECT VERSION_ID, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL, DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER
       FROM ${s}.REPORT_COLUMNS`
    );
    for (const c of v1Cols.rows ?? []) {
      const vRaw = versionIdMap.get(c.VERSION_ID);
      if (!vRaw) continue;
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1 AND COLUMN_KEY = :2`,
        [vRaw, c.COLUMN_KEY]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_COLUMNS
           (COLUMN_ID, VERSION_ID, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL, DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER)
           VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11, :12, :13)`,
          [
            raw,
            vRaw,
            c.COLUMN_KEY,
            c.RESULT_ALIAS,
            c.SOURCE_EXPRESSION,
            c.DISPLAY_LABEL,
            c.DATAX_DATA_TYPE,
            c.FORMAT_MASK,
            c.IS_SELECTABLE,
            c.IS_DEFAULT_OUTPUT,
            c.IS_SORTABLE,
            c.IS_SENSITIVE,
            c.DISPLAY_ORDER,
          ]
        );
        summary.reportColumnsMigrated += 1;
      }
    }

    const v1Filters = await conn.execute<{
      FILTER_FIELD_ID: number;
      VERSION_ID: number;
      FIELD_KEY: string;
      DISPLAY_LABEL: string;
      EXPRESSION: string;
      DATAX_DATA_TYPE: string;
      IS_CASE_INSENSITIVE: string;
      IS_LARGE_INPUT_ENABLED: string;
      VALUE_SOURCE: string;
      STATIC_VALUES_JSON: string | null;
      DISPLAY_ORDER: number;
    }>(
      `SELECT FILTER_FIELD_ID, VERSION_ID, FIELD_KEY, DISPLAY_LABEL, EXPRESSION, DATAX_DATA_TYPE, IS_CASE_INSENSITIVE, IS_LARGE_INPUT_ENABLED, VALUE_SOURCE, STATIC_VALUES_JSON, DISPLAY_ORDER
       FROM ${s}.REPORT_FILTER_FIELDS`
    );
    const ffIdMap = new Map<number, Buffer>();
    for (const f of v1Filters.rows ?? []) {
      const vRaw = versionIdMap.get(f.VERSION_ID);
      if (!vRaw) continue;
      const existing = await conn.execute<{ FILTER_FIELD_ID: Buffer }>(
        `SELECT FILTER_FIELD_ID FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1 AND FIELD_KEY = :2`,
        [vRaw, f.FIELD_KEY]
      );
      if (existing.rows && existing.rows.length > 0) {
        ffIdMap.set(f.FILTER_FIELD_ID, existing.rows[0]!.FILTER_FIELD_ID);
      } else {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_FILTER_FIELDS
           (FILTER_FIELD_ID, VERSION_ID, FIELD_KEY, DISPLAY_LABEL, EXPRESSION, DATAX_DATA_TYPE, IS_CASE_INSENSITIVE, IS_LARGE_INPUT_ENABLED, VALUE_SOURCE, STATIC_VALUES_JSON, DISPLAY_ORDER)
           VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)`,
          [
            raw,
            vRaw,
            f.FIELD_KEY,
            f.DISPLAY_LABEL,
            f.EXPRESSION,
            f.DATAX_DATA_TYPE,
            f.IS_CASE_INSENSITIVE,
            f.IS_LARGE_INPUT_ENABLED,
            f.VALUE_SOURCE === "STATIC" ? "STATIC" : "NONE",
            f.STATIC_VALUES_JSON,
            f.DISPLAY_ORDER,
          ]
        );
        ffIdMap.set(f.FILTER_FIELD_ID, raw);
        summary.filterFieldsMigrated += 1;
      }
    }

    const v1Ops = await conn.execute<{ FILTER_FIELD_ID: number; OPERATOR_CODE: string }>(
      `SELECT FILTER_FIELD_ID, OPERATOR_CODE FROM ${s}.REPORT_FILTER_OPERATORS`
    );
    for (const op of v1Ops.rows ?? []) {
      const ffRaw = ffIdMap.get(op.FILTER_FIELD_ID);
      if (!ffRaw) continue;
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_REPORT_FILTER_OPERATORS WHERE FILTER_FIELD_ID = :1 AND OPERATOR_CODE = :2`,
        [ffRaw, op.OPERATOR_CODE]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        await conn.execute(
          `INSERT INTO DZ_REPORT_FILTER_OPERATORS (FILTER_FIELD_ID, OPERATOR_CODE) VALUES (:1, :2)`,
          [ffRaw, op.OPERATOR_CODE]
        );
        summary.filterOperatorsMigrated += 1;
      }
    }

    const v1Params = await conn.execute<{
      VERSION_ID: number;
      PARAM_NAME: string;
      DISPLAY_LABEL: string;
      DATAX_DATA_TYPE: string;
      IS_REQUIRED: string;
      IS_MULTI_VALUE: string;
      DEFAULT_VALUE: string | null;
      UI_CONTROL: string;
      IS_SENSITIVE: string;
      DISPLAY_ORDER: number;
    }>(
      `SELECT VERSION_ID, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE, IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER
       FROM ${s}.REPORT_PARAMETERS`
    );
    for (const p of v1Params.rows ?? []) {
      const vRaw = versionIdMap.get(p.VERSION_ID);
      if (!vRaw) continue;
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1 AND PARAM_NAME = :2`,
        [vRaw, p.PARAM_NAME]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_PARAMETERS
           (PARAMETER_ID, VERSION_ID, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE, IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER)
           VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)`,
          [
            raw,
            vRaw,
            p.PARAM_NAME,
            p.DISPLAY_LABEL,
            p.DATAX_DATA_TYPE,
            p.IS_REQUIRED,
            p.IS_MULTI_VALUE,
            p.DEFAULT_VALUE,
            p.UI_CONTROL,
            p.IS_SENSITIVE,
            p.DISPLAY_ORDER,
          ]
        );
        summary.parametersMigrated += 1;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // Validate SQL & promote compliant versions AFTER child rows are inserted
  for (const promo of pendingVersionPromotions) {
    let sqlValid = true;
    if (promo.reportMode === "SQL") {
      if (!promo.sqlText || !promo.sqlText.trim()) {
        sqlValid = false;
      } else {
        const res = validateAdminSql(promo.sqlText, promo.sqlMode === "PLACEHOLDER" ? "PLACEHOLDER" : "WRAP");
        sqlValid = res.valid;
      }
    }
    const finalStatus = sqlValid ? promo.targetStatus : "DRAFT";
    if (finalStatus !== "DRAFT") {
      await conn.execute(
        `UPDATE DZ_REPORT_VERSIONS SET STATUS = :1 WHERE VERSION_ID = :2`,
        [finalStatus, promo.versionRaw]
      );
      if (finalStatus === "PUBLISHED") {
        await conn.execute(
          `UPDATE DZ_REPORTS SET CURRENT_VERSION_ID = :1 WHERE REPORT_ID = :2`,
          [promo.versionRaw, promo.reportRaw]
        );
      }
    }
  }

  // 7. Report Permissions & Column Restrictions (fail closed if any restriction/grant cannot map!)
  try {
    const v1Perms = await conn.execute<{
      REPORT_ID: number;
      GRANTEE_TYPE: string;
      GRANTEE_ID: number;
      CAN_RUN: string;
      CAN_EXPORT: string;
      CAN_EDIT: string;
    }>(`SELECT REPORT_ID, GRANTEE_TYPE, GRANTEE_ID, CAN_RUN, CAN_EXPORT, CAN_EDIT FROM ${s}.REPORT_PERMISSIONS`);
    for (const perm of v1Perms.rows ?? []) {
      const rRaw = reportIdMap.get(perm.REPORT_ID);
      const gRaw = perm.GRANTEE_TYPE === "ROLE" ? roleIdMap.get(perm.GRANTEE_ID) : userIdMap.get(perm.GRANTEE_ID);
      if (!rRaw || !gRaw) {
        throw new Error(
          `Unmapped permission entry during v1 cutover (report=${perm.REPORT_ID}, granteeType=${perm.GRANTEE_TYPE}, grantee=${perm.GRANTEE_ID}).`
        );
      }
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_REPORT_PERMISSIONS WHERE REPORT_ID = :1 AND GRANTEE_TYPE = :2 AND GRANTEE_ID = :3`,
        [rRaw, perm.GRANTEE_TYPE, gRaw]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_PERMISSIONS (PERMISSION_ID, REPORT_ID, GRANTEE_TYPE, GRANTEE_ID, CAN_RUN, CAN_EXPORT, CAN_EDIT, GRANTED_BY)
           VALUES (:1, :2, :3, :4, :5, :6, :7, 'v1-cutover')`,
          [raw, rRaw, perm.GRANTEE_TYPE, gRaw, perm.CAN_RUN, perm.CAN_EXPORT, perm.CAN_EDIT]
        );
        summary.permissionsMigrated += 1;
      }
    }

    const v1Restr = await conn.execute<{
      REPORT_ID: number;
      COLUMN_KEY: string;
      GRANTEE_TYPE: string;
      GRANTEE_ID: number;
      IS_HIDDEN: string;
    }>(`SELECT REPORT_ID, COLUMN_KEY, GRANTEE_TYPE, GRANTEE_ID, IS_HIDDEN FROM ${s}.REPORT_COLUMN_RESTRICTIONS`);
    for (const cr of v1Restr.rows ?? []) {
      const rRaw = reportIdMap.get(cr.REPORT_ID);
      const gRaw = cr.GRANTEE_TYPE === "ROLE" ? roleIdMap.get(cr.GRANTEE_ID) : userIdMap.get(cr.GRANTEE_ID);
      if (!rRaw || !gRaw) {
        throw new Error(
          `Unmapped hidden column restriction during v1 cutover (report=${cr.REPORT_ID}, column=${cr.COLUMN_KEY}, granteeType=${cr.GRANTEE_TYPE}, grantee=${cr.GRANTEE_ID}).`
        );
      }
      const existing = await conn.execute<{ CNT: number }>(
        `SELECT COUNT(*) AS CNT FROM DZ_REPORT_COLUMN_RESTRICTIONS WHERE REPORT_ID = :1 AND COLUMN_KEY = :2 AND GRANTEE_TYPE = :3 AND GRANTEE_ID = :4`,
        [rRaw, cr.COLUMN_KEY, cr.GRANTEE_TYPE, gRaw]
      );
      if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
        const { raw } = newUuidRaw();
        await conn.execute(
          `INSERT INTO DZ_REPORT_COLUMN_RESTRICTIONS (RESTRICTION_ID, REPORT_ID, COLUMN_KEY, GRANTEE_TYPE, GRANTEE_ID, IS_HIDDEN, CREATED_BY)
           VALUES (:1, :2, :3, :4, :5, :6, 'v1-cutover')`,
          [raw, rRaw, cr.COLUMN_KEY, cr.GRANTEE_TYPE, gRaw, cr.IS_HIDDEN]
        );
        summary.columnRestrictionsMigrated += 1;
      }
    }
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  // 8. Templates (idempotent by REPORT_ID + USER_ID + TEMPLATE_NAME)
  const v1Templates = await conn.execute<{
    REPORT_ID: number;
    VERSION_ID: number;
    USER_ID: number;
    TEMPLATE_NAME: string;
    DESCRIPTION: string | null;
    PARAMETERS_JSON: string | null;
    FILTER_TREE_JSON: string | null;
    SORTS_JSON: string | null;
    SELECTED_COLUMNS: string | null;
  }>(
    `SELECT REPORT_ID, VERSION_ID, USER_ID, TEMPLATE_NAME, DESCRIPTION, PARAMETERS_JSON, FILTER_TREE_JSON, SORTS_JSON, SELECTED_COLUMNS
     FROM ${s}.REPORT_TEMPLATES`
  );

  for (const t of v1Templates.rows ?? []) {
    const rRaw = reportIdMap.get(t.REPORT_ID);
    const vRaw = versionIdMap.get(t.VERSION_ID);
    const uRaw = userIdMap.get(t.USER_ID);
    if (!rRaw || !vRaw || !uRaw) continue;

    const existing = await conn.execute<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM DZ_REPORT_TEMPLATES WHERE REPORT_ID = :1 AND USER_ID = :2 AND TEMPLATE_NAME = :3`,
      [rRaw, uRaw, t.TEMPLATE_NAME]
    );
    if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
      const { raw } = newUuidRaw();
      await conn.execute(
        `INSERT INTO DZ_REPORT_TEMPLATES
         (TEMPLATE_ID, REPORT_ID, VERSION_ID, USER_ID, TEMPLATE_NAME, DESCRIPTION, PARAMETERS_JSON, FILTER_TREE_JSON, SORTS_JSON, SELECTED_COLUMNS_JSON, COMPATIBILITY_STATUS)
         VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, 'NEEDS_REVIEW')`,
        [
          raw,
          rRaw,
          vRaw,
          uRaw,
          t.TEMPLATE_NAME,
          t.DESCRIPTION,
          t.PARAMETERS_JSON,
          t.FILTER_TREE_JSON,
          t.SORTS_JSON,
          t.SELECTED_COLUMNS,
        ]
      );
      summary.templatesMigrated += 1;
    }
  }

  // 9. Favorites (idempotent by REPORT_ID + USER_ID)
  const v1Favs = await conn.execute<{ REPORT_ID: number; USER_ID: number }>(
    `SELECT REPORT_ID, USER_ID FROM ${s}.REPORT_FAVORITES`
  );
  for (const f of v1Favs.rows ?? []) {
    const rRaw = reportIdMap.get(f.REPORT_ID);
    const uRaw = userIdMap.get(f.USER_ID);
    if (!rRaw || !uRaw) continue;
    const existing = await conn.execute<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT FROM DZ_REPORT_FAVORITES WHERE REPORT_ID = :1 AND USER_ID = :2`,
      [rRaw, uRaw]
    );
    if ((existing.rows?.[0]?.CNT ?? 0) === 0) {
      const { raw } = newUuidRaw();
      await conn.execute(
        `INSERT INTO DZ_REPORT_FAVORITES (FAVORITE_ID, REPORT_ID, USER_ID) VALUES (:1, :2, :3)`,
        [raw, rRaw, uRaw]
      );
      summary.favoritesMigrated += 1;
    }
  }

  await conn.commit();
  return summary;
  } catch (err) {
    await conn.rollback?.().catch(() => {});
    throw err;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  withConnection((conn) => migrateFromV1(conn))
    .then(async (summary) => {
      console.log("v1 -> v2 cutover migration complete:", summary);
      await closePool();
    })
    .catch(async (err) => {
      console.error("v1 -> v2 cutover migration failed:", err);
      await closePool().catch(() => {});
      process.exit(1);
    });
}
