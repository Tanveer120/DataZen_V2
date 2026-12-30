import type oracledb from "oracledb";
import { rawToUuid, uuidToRaw } from "../db/raw.js";
import { notFoundError, authzError } from "../domain/errors/AppError.js";
import * as reportRepo from "../repositories/reportRepo.js";
import { authorizeReportAccess, getUserEffectiveRoleIds } from "./reportLifecycleService.js";
import {
  evaluateTemplateCompatibility,
  type CompatibilityIssue,
  type CompatibilityResult,
  type TargetVersionSchema,
  type TemplatePayload,
} from "../domain/versioning/compatibility.js";
import type { SortSpec } from "../domain/compiler/compiler.js";
import type { FilterGroup } from "../domain/filters/filterTree.js";
import type { OperatorCode } from "../domain/operators/catalogue.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadVersionSchema(
  conn: oracledb.Connection,
  versionId: string,
  opts?: { isAdmin?: boolean; restrictedColKeys?: ReadonlySet<string> }
): Promise<TargetVersionSchema> {
  const vRaw = uuidToRaw(versionId);
  const hideSensitive = opts?.isAdmin === false;

  const colRes = await conn.execute<{
    COLUMN_KEY: string;
    IS_SELECTABLE: string;
    IS_SORTABLE: string;
    IS_DEFAULT_OUTPUT: string;
    IS_SENSITIVE?: string | null;
  }>(
    `SELECT COLUMN_KEY, IS_SELECTABLE, IS_SORTABLE, IS_DEFAULT_OUTPUT, IS_SENSITIVE
     FROM DZ_REPORT_COLUMNS
     WHERE VERSION_ID = :1
     ORDER BY DISPLAY_ORDER`,
    [vRaw]
  );

  const visibleCols = (colRes.rows ?? []).filter((c) => {
    if (!hideSensitive) return true;
    if (c.IS_SENSITIVE === "Y") return false;
    if (opts?.restrictedColKeys?.has(c.COLUMN_KEY.toUpperCase())) return false;
    return true;
  });

  const ffRes = await conn.execute<{
    FILTER_FIELD_ID: Buffer;
    FIELD_KEY: string;
    SOURCE_COLUMN_KEY?: string | null;
    IS_SENSITIVE?: string | null;
    DATAX_DATA_TYPE: DataxDataType;
  }>(
    `SELECT FILTER_FIELD_ID, FIELD_KEY, SOURCE_COLUMN_KEY, IS_SENSITIVE, DATAX_DATA_TYPE
     FROM DZ_REPORT_FILTER_FIELDS
     WHERE VERSION_ID = :1
     ORDER BY DISPLAY_ORDER`,
    [vRaw]
  );

  const visibleFilters = (ffRes.rows ?? []).filter((f) => {
    if (!hideSensitive) return true;
    if (f.IS_SENSITIVE === "Y") return false;
    const srcCol = (f.SOURCE_COLUMN_KEY ?? f.FIELD_KEY).toUpperCase();
    if (opts?.restrictedColKeys?.has(srcCol)) return false;
    return true;
  });

  const opRes = await conn.execute<{
    FILTER_FIELD_ID: Buffer;
    OPERATOR_CODE: OperatorCode;
  }>(
    `SELECT rfo.FILTER_FIELD_ID, rfo.OPERATOR_CODE
     FROM DZ_REPORT_FILTER_OPERATORS rfo
     JOIN DZ_REPORT_FILTER_FIELDS rff ON rff.FILTER_FIELD_ID = rfo.FILTER_FIELD_ID
     WHERE rff.VERSION_ID = :1`,
    [vRaw]
  );

  const opsByField = new Map<string, OperatorCode[]>();
  for (const op of opRes.rows ?? []) {
    const id = rawToUuid(op.FILTER_FIELD_ID);
    const arr = opsByField.get(id) ?? [];
    arr.push(op.OPERATOR_CODE);
    opsByField.set(id, arr);
  }

  const paramRes = await conn.execute<{
    PARAM_NAME: string;
    IS_REQUIRED: string;
    IS_SENSITIVE?: string | null;
    DEFAULT_VALUE: string | null;
  }>(
    `SELECT PARAM_NAME, IS_REQUIRED, IS_SENSITIVE, DEFAULT_VALUE
     FROM DZ_REPORT_PARAMETERS
     WHERE VERSION_ID = :1
     ORDER BY DISPLAY_ORDER`,
    [vRaw]
  );

  return {
    versionId,
    columns: visibleCols.map((c) => ({
      columnKey: c.COLUMN_KEY,
      isSelectable: c.IS_SELECTABLE === "Y",
      isSortable: c.IS_SORTABLE === "Y",
      isDefaultOutput: c.IS_DEFAULT_OUTPUT === "Y",
    })),
    filterFields: visibleFilters.map((f) => ({
      fieldKey: f.FIELD_KEY,
      dataxDataType: f.DATAX_DATA_TYPE,
      allowedOperators: opsByField.get(rawToUuid(f.FILTER_FIELD_ID)) ?? [],
    })),
    parameters: (paramRes.rows ?? []).map((p) => ({
      paramName: p.PARAM_NAME,
      isRequired: p.IS_REQUIRED === "Y",
      defaultValue: hideSensitive && p.IS_SENSITIVE === "Y" ? null : p.DEFAULT_VALUE,
    })),
  };
}

/**
 * Batch-revalidate all saved templates for a report when a new version is published.
 * Runs inside the caller's publish transaction.
 */
export async function revalidateTemplatesForReport(
  conn: oracledb.Connection,
  reportId: string,
  targetVersionId: string
): Promise<{ checked: number; valid: number; migrated: number; needsReview: number; invalid: number }> {
  const schema = await loadVersionSchema(conn, targetVersionId);
  const rRaw = uuidToRaw(reportId);

  const tplRes = await conn.execute<{
    TEMPLATE_ID: Buffer;
    VERSION_ID: Buffer;
    SELECTED_COLUMNS_JSON: string | null;
    FILTER_TREE_JSON: string | null;
    SORTS_JSON: string | null;
    PARAMETERS_JSON: string | null;
  }>(
    `SELECT TEMPLATE_ID, VERSION_ID, SELECTED_COLUMNS_JSON, FILTER_TREE_JSON, SORTS_JSON, PARAMETERS_JSON
     FROM DZ_REPORT_TEMPLATES
     WHERE REPORT_ID = :1`,
    [rRaw]
  );

  const counts = { checked: 0, valid: 0, migrated: 0, needsReview: 0, invalid: 0 };

  for (const row of tplRes.rows ?? []) {
    counts.checked += 1;
    const payload: TemplatePayload = {
      selectedColumns: parseJsonSafe<string[]>(row.SELECTED_COLUMNS_JSON, []),
      filterTree: parseJsonSafe<FilterGroup | null>(row.FILTER_TREE_JSON, null),
      sorts: parseJsonSafe<SortSpec[]>(row.SORTS_JSON, []),
      parameters: parseJsonSafe<Record<string, unknown>>(row.PARAMETERS_JSON, {}),
    };

    const result = evaluateTemplateCompatibility(payload, schema, rawToUuid(row.VERSION_ID));

    if (result.status === "VALID") counts.valid += 1;
    else if (result.status === "MIGRATED") counts.migrated += 1;
    else if (result.status === "NEEDS_REVIEW") counts.needsReview += 1;
    else counts.invalid += 1;

    await conn.execute(
      `UPDATE DZ_REPORT_TEMPLATES
       SET COMPATIBILITY_STATUS = :1,
           DIAGNOSTICS_JSON = :2,
           LAST_CHECKED_AT = SYSTIMESTAMP,
           UPDATED_AT = SYSTIMESTAMP
       WHERE TEMPLATE_ID = :3`,
      [result.status, JSON.stringify(result.issues), row.TEMPLATE_ID]
    );
  }

  return counts;
}

export interface CheckedTemplateResult {
  templateId: string;
  reportId: string;
  templateName: string;
  compatibility: CompatibilityResult;
}

/**
 * Evaluate a user's template against the report's current published version.
 * Auto-repairs and persists NEEDS_REVIEW / MIGRATED templates on open; returns diagnostics for INVALID.
 */
export async function checkAndRepairTemplate(
  conn: oracledb.Connection,
  templateId: string,
  userId: string,
  opts?: { expectedReportId?: string; isAdmin?: boolean; roleIds?: string[] }
): Promise<CheckedTemplateResult> {
  const res = await conn.execute<{
    TEMPLATE_ID: Buffer;
    REPORT_ID: Buffer;
    VERSION_ID: Buffer;
    TEMPLATE_NAME: string;
    SELECTED_COLUMNS_JSON: string | null;
    FILTER_TREE_JSON: string | null;
    SORTS_JSON: string | null;
    PARAMETERS_JSON: string | null;
    CURRENT_VERSION_ID: Buffer | null;
    IS_ARCHIVED?: string | null;
    VERSION_STATUS?: string | null;
  }>(
    `SELECT t.TEMPLATE_ID, t.REPORT_ID, t.VERSION_ID, t.TEMPLATE_NAME,
            t.SELECTED_COLUMNS_JSON, t.FILTER_TREE_JSON, t.SORTS_JSON, t.PARAMETERS_JSON,
            r.CURRENT_VERSION_ID, r.IS_ARCHIVED, rv.STATUS AS VERSION_STATUS
     FROM DZ_REPORT_TEMPLATES t
     JOIN DZ_REPORTS r ON r.REPORT_ID = t.REPORT_ID
     LEFT JOIN DZ_REPORT_VERSIONS rv ON rv.VERSION_ID = r.CURRENT_VERSION_ID
     WHERE t.TEMPLATE_ID = :1 AND t.USER_ID = :2`,
    [uuidToRaw(templateId), uuidToRaw(userId)]
  );

  const row = res.rows?.[0];
  if (!row || !row.CURRENT_VERSION_ID || row.IS_ARCHIVED === "Y") {
    throw notFoundError("Saved template not found");
  }
  const reportId = rawToUuid(row.REPORT_ID);
  if (opts?.expectedReportId && reportId !== opts.expectedReportId) {
    throw authzError("Template does not belong to the requested report.", "TEMPLATE_REPORT_MISMATCH");
  }
  if (row.VERSION_STATUS && row.VERSION_STATUS !== "PUBLISHED") {
    throw notFoundError("Published report version not found");
  }

  let restrictedColKeys: Set<string> | undefined;
  const isAdmin = opts?.isAdmin ?? false;
  if (opts && !isAdmin) {
    const roleIds = opts.roleIds ?? (await getUserEffectiveRoleIds(conn, userId));
    await authorizeReportAccess(conn, { reportId, userId, roleIds, isAdmin: false, requiredGrant: "canRun" }, []);
    const restrictions = await reportRepo.listColumnRestrictions(conn, reportId);
    restrictedColKeys = new Set(
      restrictions
        .filter(
          (r) =>
            r.isHidden &&
            ((r.granteeType === "USER" && r.granteeId === userId) ||
              (r.granteeType === "ROLE" && roleIds.includes(r.granteeId)))
        )
        .map((r) => r.columnKey.toUpperCase())
    );
  }

  const targetVersionId = rawToUuid(row.CURRENT_VERSION_ID);
  const schema = await loadVersionSchema(conn, targetVersionId, {
    isAdmin: opts ? isAdmin : true,
    restrictedColKeys,
  });
  const payload: TemplatePayload = {
    selectedColumns: parseJsonSafe<string[]>(row.SELECTED_COLUMNS_JSON, []),
    filterTree: parseJsonSafe<FilterGroup | null>(row.FILTER_TREE_JSON, null),
    sorts: parseJsonSafe<SortSpec[]>(row.SORTS_JSON, []),
    parameters: parseJsonSafe<Record<string, unknown>>(row.PARAMETERS_JSON, {}),
  };

  const compatibility = evaluateTemplateCompatibility(payload, schema, rawToUuid(row.VERSION_ID));

  if (compatibility.status !== "INVALID") {
    const nextStatus = compatibility.status === "MIGRATED" ? "VALID" : compatibility.status;
    await conn.execute(
      `UPDATE DZ_REPORT_TEMPLATES
       SET VERSION_ID = :1,
           SELECTED_COLUMNS_JSON = :2,
           FILTER_TREE_JSON = :3,
           SORTS_JSON = :4,
           PARAMETERS_JSON = :5,
           COMPATIBILITY_STATUS = :6,
           DIAGNOSTICS_JSON = :7,
           LAST_CHECKED_AT = SYSTIMESTAMP,
           UPDATED_AT = SYSTIMESTAMP
       WHERE TEMPLATE_ID = :8`,
      [
        row.CURRENT_VERSION_ID,
        JSON.stringify(compatibility.repaired.selectedColumns),
        JSON.stringify(compatibility.repaired.filterTree),
        JSON.stringify(compatibility.repaired.sorts),
        JSON.stringify(compatibility.repaired.parameters),
        nextStatus,
        JSON.stringify(compatibility.issues),
        row.TEMPLATE_ID,
      ]
    );
    await conn.commit();
  } else {
    await conn.execute(
      `UPDATE DZ_REPORT_TEMPLATES
       SET COMPATIBILITY_STATUS = 'INVALID',
           DIAGNOSTICS_JSON = :1,
           LAST_CHECKED_AT = SYSTIMESTAMP,
           UPDATED_AT = SYSTIMESTAMP
       WHERE TEMPLATE_ID = :2`,
      [JSON.stringify(compatibility.issues), row.TEMPLATE_ID]
    );
    await conn.commit();
  }

  return {
    templateId,
    reportId: rawToUuid(row.REPORT_ID),
    templateName: row.TEMPLATE_NAME,
    compatibility,
  };
}

export function parseDiagnostics(json: string | null | undefined): CompatibilityIssue[] {
  return parseJsonSafe<CompatibilityIssue[]>(json, []);
}
