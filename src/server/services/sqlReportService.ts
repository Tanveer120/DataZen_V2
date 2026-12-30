import crypto from "node:crypto";
import type oracledb from "oracledb";
import { validateAdminSql } from "../domain/sqlmode/validator.js";
import { newUuidRaw, uuidToRaw } from "../db/raw.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import {
  assertVersionBelongsToReport,
  authorizeReportEdit,
  resolveEditableVersionId,
  type ReportActor,
} from "./reportLifecycleService.js";
import { recordAuditEvent } from "./auditService.js";
import { listActiveSourceKeys, type DataxDataType } from "../repositories/dataSourceRepo.js";

export interface SqlParameterDraft {
  paramName: string;
  displayLabel: string;
  dataxDataType: DataxDataType;
  isRequired: boolean;
  isMultiValue: boolean;
  defaultValue: string | null;
}

export interface SqlDraftDetails {
  versionId: string;
  reportId: string;
  versionNumber: number;
  status: string;
  sqlMode: "WRAP" | "PLACEHOLDER";
  sqlText: string;
  columns: Array<{ columnKey: string; resultAlias: string; displayLabel: string; dataxDataType: DataxDataType }>;
  parameters?: SqlParameterDraft[];
}

export async function getSqlDraft(
  conn: oracledb.Connection,
  reportId: string,
  actor?: ReportActor
): Promise<SqlDraftDetails> {
  if (actor) {
    await authorizeReportEdit(conn, { ...actor, reportId });
  }
  const rRaw = uuidToRaw(reportId);
  const verRes = await conn.execute<{
    VERSION_ID: Buffer;
    VERSION_NUMBER: number;
    STATUS: string;
    SQL_MODE: "WRAP" | "PLACEHOLDER" | null;
    SQL_TEXT: string | null;
  }>(
    `SELECT VERSION_ID, VERSION_NUMBER, STATUS, SQL_MODE, SQL_TEXT
     FROM DZ_REPORT_VERSIONS
     WHERE REPORT_ID = :1
     ORDER BY CASE WHEN STATUS = 'DRAFT' THEN 0 ELSE 1 END, VERSION_NUMBER DESC
     FETCH NEXT 1 ROWS ONLY`,
    [rRaw]
  );
  const v = verRes.rows?.[0];
  if (!v) throw notFoundError("Report version not found");

  const colsRes = await conn.execute<{
    COLUMN_KEY: string;
    RESULT_ALIAS: string;
    DISPLAY_LABEL: string;
    DATAX_DATA_TYPE: DataxDataType;
  }>(
    `SELECT COLUMN_KEY, RESULT_ALIAS, DISPLAY_LABEL, DATAX_DATA_TYPE
     FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`,
    [v.VERSION_ID]
  );

  const paramsRes = await conn.execute<{
    PARAM_NAME: string;
    DISPLAY_LABEL: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_REQUIRED: string;
    IS_MULTI_VALUE: string;
    DEFAULT_VALUE: string | null;
  }>(
    `SELECT PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE, IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE
     FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1 ORDER BY DISPLAY_ORDER`,
    [v.VERSION_ID]
  );

  return {
    versionId: v.VERSION_ID.toString("hex").replace(
      /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
      "$1-$2-$3-$4-$5"
    ),
    reportId,
    versionNumber: v.VERSION_NUMBER,
    status: v.STATUS,
    sqlMode: v.SQL_MODE ?? "WRAP",
    sqlText: v.SQL_TEXT ?? "",
    columns: (colsRes.rows ?? []).map((c) => ({
      columnKey: c.COLUMN_KEY,
      resultAlias: c.RESULT_ALIAS,
      displayLabel: c.DISPLAY_LABEL,
      dataxDataType: c.DATAX_DATA_TYPE,
    })),
    parameters: (paramsRes.rows ?? []).map((p) => ({
      paramName: p.PARAM_NAME,
      displayLabel: p.DISPLAY_LABEL,
      dataxDataType: p.DATAX_DATA_TYPE,
      isRequired: p.IS_REQUIRED === "Y",
      isMultiValue: p.IS_MULTI_VALUE === "Y",
      defaultValue: p.DEFAULT_VALUE,
    })),
  };
}

export async function saveSqlDraft(
  conn: oracledb.Connection,
  input: {
    reportId?: string;
    versionId: string;
    sqlText: string;
    sqlMode: "WRAP" | "PLACEHOLDER";
    columns?: Array<{ columnKey: string; displayLabel: string; dataxDataType: DataxDataType }>;
    parameters?: SqlParameterDraft[];
    actorUsername?: string;
    actor?: ReportActor;
  }
): Promise<{ warnings: string[] }> {
  const sourceKeys = await listActiveSourceKeys(conn);
  const validation = validateAdminSql(input.sqlText, input.sqlMode, {
    approvedSources: sourceKeys.qualified,
    approvedUnqualifiedNames: sourceKeys.names,
  });
  if (!validation.valid) {
    throw validationError(validation.errors.join(" "));
  }

  const editableVersionId = await resolveEditableVersionId(conn, input.versionId, input.actorUsername ?? "admin", {
    reportId: input.reportId,
    actor: input.actor,
  });
  const vRaw = uuidToRaw(editableVersionId);

  const defHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ sqlMode: input.sqlMode, sqlText: input.sqlText }))
    .digest("hex");

  await conn.execute(
    `UPDATE DZ_REPORT_VERSIONS
     SET SQL_TEXT = :1, SQL_MODE = :2, DEFINITION_HASH = :3
     WHERE VERSION_ID = :4`,
    [input.sqlText, input.sqlMode, defHash, vRaw]
  );

  if (input.columns && input.columns.length > 0) {
    // Preserve existing column metadata (IS_SENSITIVE, FORMAT_MASK, DISPLAY_LABEL, flags) across draft re-saves
    const existingColsRes = await conn.execute<{
      COLUMN_KEY: string;
      DISPLAY_LABEL: string;
      FORMAT_MASK: string | null;
      IS_SELECTABLE: string;
      IS_DEFAULT_OUTPUT: string;
      IS_SORTABLE: string;
      IS_SENSITIVE: string;
    }>(
      `SELECT COLUMN_KEY, DISPLAY_LABEL, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE
       FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1`,
      [vRaw]
    );
    const existingCols = new Map(
      (existingColsRes.rows ?? []).map((r) => [r.COLUMN_KEY.toUpperCase(), r])
    );
    await conn.execute(`DELETE FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1`, [vRaw]);
    let order = 1;
    for (const col of input.columns) {
      const prev = existingCols.get(col.columnKey.toUpperCase());
      const { raw: colId } = newUuidRaw();
      await conn.execute(
        `INSERT INTO DZ_REPORT_COLUMNS (
           COLUMN_ID, VERSION_ID, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL,
           DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER
         ) VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11, :12, :13)`,
        [
          colId,
          vRaw,
          col.columnKey,
          col.columnKey,
          col.columnKey,
          prev?.DISPLAY_LABEL || col.displayLabel,
          col.dataxDataType,
          prev?.FORMAT_MASK ?? null,
          prev?.IS_SELECTABLE ?? "Y",
          prev?.IS_DEFAULT_OUTPUT ?? "Y",
          prev?.IS_SORTABLE ?? "Y",
          prev?.IS_SENSITIVE ?? "N",
          order++,
        ]
      );
    }
  }

  if (input.parameters !== undefined) {
    const existingParamsRes = await conn.execute<{
      PARAM_NAME: string;
      UI_CONTROL: string | null;
      IS_SENSITIVE: string;
    }>(`SELECT PARAM_NAME, UI_CONTROL, IS_SENSITIVE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`, [vRaw]);
    const existingParams = new Map(
      (existingParamsRes.rows ?? []).map((r) => [r.PARAM_NAME.toUpperCase(), r])
    );
    await conn.execute(`DELETE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`, [vRaw]);
    let pOrder = 1;
    for (const p of input.parameters) {
      const name = p.paramName.trim();
      if (!name) continue;
      const prev = existingParams.get(name.toUpperCase());
      const { raw: pId } = newUuidRaw();
      await conn.execute(
        `INSERT INTO DZ_REPORT_PARAMETERS (
           PARAMETER_ID, VERSION_ID, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE,
           IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER
         ) VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)`,
        [
          pId,
          vRaw,
          name,
          p.displayLabel.trim() || name,
          p.dataxDataType,
          p.isRequired ? "Y" : "N",
          p.isMultiValue ? "Y" : "N",
          p.defaultValue?.trim() || null,
          prev?.UI_CONTROL ?? null,
          prev?.IS_SENSITIVE ?? "N",
          pOrder++,
        ]
      );
    }
  }

  await conn.commit();
  await recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_VERSION_SAVED",
    actorUserId: input.actor?.userId ?? null,
    actorUsername: input.actorUsername ?? "admin",
    targetType: "REPORT_VERSION",
    targetId: editableVersionId,
    detail: { reportId: input.reportId ?? null, mode: "SQL", sqlMode: input.sqlMode },
  });
  return { warnings: validation.warnings };
}

export async function runSqlTestPreview(
  conn: oracledb.Connection,
  sql: string,
  sqlMode: "WRAP" | "PLACEHOLDER",
  sampleBinds: Record<string, unknown> = {},
  opts?: {
    reportId?: string;
    versionId?: string;
    actor?: ReportActor;
    actorUsername?: string;
    approvedSources?: ReadonlySet<string>;
    approvedUnqualifiedNames?: ReadonlySet<string>;
  }
): Promise<{ columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }> {
  if (opts?.actor && opts?.reportId) {
    await authorizeReportEdit(conn, { ...opts.actor, reportId: opts.reportId });
  }
  if (opts?.reportId && opts?.versionId) {
    await assertVersionBelongsToReport(conn, opts.reportId, opts.versionId);
  }

  const sourceKeys = opts?.approvedSources
    ? { qualified: opts.approvedSources, names: opts.approvedUnqualifiedNames }
    : await listActiveSourceKeys(conn);
  const validation = validateAdminSql(sql, sqlMode, {
    approvedSources: sourceKeys.qualified,
    approvedUnqualifiedNames: sourceKeys.names,
  });
  if (!validation.valid) {
    throw validationError(validation.errors.join(" "));
  }

  const cleanSql = sql.replace(/\/\* DATA(?:X|ZEN)_FILTERS \*\//g, "");
  const limitedSql = `SELECT * FROM (${cleanSql}\n) WHERE ROWNUM <= 100`;
  const binds: Record<string, unknown> = {};
  for (const b of validation.declaredBinds) {
    binds[b] = sampleBinds[b] ?? sampleBinds[b.toUpperCase()] ?? null;
  }

  conn.callTimeout = 30_000;
  const start = Date.now();
  const res = await conn.execute(limitedSql, binds as unknown as oracledb.BindParameters);
  const elapsedMs = Date.now() - start;

  // Fire out-of-transaction audit asynchronously so we never acquire a second pool conn inside withReportConnection
  void recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_PREVIEW_EXECUTED",
    actorUserId: opts?.actor?.userId ?? null,
    actorUsername: opts?.actorUsername ?? null,
    targetType: "REPORT",
    targetId: opts?.reportId ?? null,
    detail: { mode: "SQL", versionId: opts?.versionId ?? null, elapsedMs },
  });

  const columns = (res.metaData ?? []).map((m) => String(m.name ?? ""));
  const rows = (res.rows ?? []) as Record<string, unknown>[];
  return { columns, rows, elapsedMs };
}
