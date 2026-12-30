import crypto from "node:crypto";
import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import {
  assertVersionBelongsToReport,
  authorizeReportEdit,
  resolveEditableVersionId,
  type ReportActor,
} from "./reportLifecycleService.js";
import { recordAuditEvent } from "./auditService.js";
import {
  buildVisualQuery,
  type VisualCompiledResult,
} from "../domain/visual/queryBuilder.js";
import {
  VisualDefinitionSchema,
  type ApprovedDataSourceCatalog,
  type VisualDefinition,
} from "../domain/visual/schema.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";

export interface VisualDataSourceOption {
  sourceId: string;
  oracleOwner: string;
  oracleName: string;
  displayName: string;
  columns: Array<{ columnName: string; dataxDataType: DataxDataType }>;
}

export interface VisualDraftDetails {
  versionId: string;
  reportId: string;
  versionNumber: number;
  status: string;
  sqlText: string;
  visualDefinition: VisualDefinition | null;
  dataSources: VisualDataSourceOption[];
}

export async function loadApprovedCatalog(
  conn: oracledb.Connection
): Promise<{ catalog: ApprovedDataSourceCatalog; options: VisualDataSourceOption[] }> {
  const dsRes = await conn.execute<{
    SOURCE_ID: Buffer;
    ORACLE_OWNER: string;
    ORACLE_NAME: string;
    DISPLAY_NAME: string;
  }>(
    `SELECT SOURCE_ID, ORACLE_OWNER, ORACLE_NAME, DISPLAY_NAME
     FROM DZ_DATA_SOURCES
     WHERE IS_ACTIVE = 'Y'
     ORDER BY DISPLAY_NAME`
  );

  const colRes = await conn.execute<{
    SOURCE_ID: Buffer;
    COLUMN_NAME: string;
    DATAX_DATA_TYPE: DataxDataType;
  }>(
    `SELECT c.SOURCE_ID, c.COLUMN_NAME, c.DATAX_DATA_TYPE
     FROM DZ_DATA_SOURCE_COLUMNS c
     JOIN DZ_DATA_SOURCES ds ON ds.SOURCE_ID = c.SOURCE_ID
     WHERE ds.IS_ACTIVE = 'Y'
     ORDER BY c.COLUMN_ORDER`
  );

  const colsBySource = new Map<string, Array<{ columnName: string; dataxDataType: DataxDataType }>>();
  for (const row of colRes.rows ?? []) {
    const sid = rawToUuid(row.SOURCE_ID);
    const list = colsBySource.get(sid) ?? [];
    list.push({ columnName: row.COLUMN_NAME, dataxDataType: row.DATAX_DATA_TYPE });
    colsBySource.set(sid, list);
  }

  const catalog: ApprovedDataSourceCatalog = new Map();
  const options: VisualDataSourceOption[] = [];

  for (const ds of dsRes.rows ?? []) {
    const sid = rawToUuid(ds.SOURCE_ID);
    const cols = colsBySource.get(sid) ?? [];
    catalog.set(sid, {
      sourceId: sid,
      oracleOwner: ds.ORACLE_OWNER,
      oracleName: ds.ORACLE_NAME,
      columns: new Map(cols.map((c) => [c.columnName.toUpperCase(), c.dataxDataType])),
    });
    options.push({
      sourceId: sid,
      oracleOwner: ds.ORACLE_OWNER,
      oracleName: ds.ORACLE_NAME,
      displayName: ds.DISPLAY_NAME,
      columns: cols,
    });
  }

  return { catalog, options };
}

export async function getVisualDraft(
  conn: oracledb.Connection,
  reportId: string,
  actor?: ReportActor
): Promise<VisualDraftDetails> {
  if (actor) {
    await authorizeReportEdit(conn, { ...actor, reportId });
  }
  const verRes = await conn.execute<{
    VERSION_ID: Buffer;
    VERSION_NUMBER: number;
    STATUS: string;
    SQL_TEXT: string | null;
    VISUAL_DEFINITION_JSON: string | null;
  }>(
    `SELECT VERSION_ID, VERSION_NUMBER, STATUS, SQL_TEXT, VISUAL_DEFINITION_JSON
     FROM DZ_REPORT_VERSIONS
     WHERE REPORT_ID = :1
     ORDER BY CASE WHEN STATUS = 'DRAFT' THEN 0 ELSE 1 END, VERSION_NUMBER DESC
     FETCH NEXT 1 ROWS ONLY`,
    [uuidToRaw(reportId)]
  );

  const v = verRes.rows?.[0];
  if (!v) throw notFoundError("Report version not found");

  let parsedDef: VisualDefinition | null = null;
  if (v.VISUAL_DEFINITION_JSON) {
    try {
      parsedDef = JSON.parse(v.VISUAL_DEFINITION_JSON) as VisualDefinition;
    } catch {
      parsedDef = null;
    }
  }

  const { options } = await loadApprovedCatalog(conn);
  return {
    versionId: rawToUuid(v.VERSION_ID),
    reportId,
    versionNumber: v.VERSION_NUMBER,
    status: v.STATUS,
    sqlText: v.SQL_TEXT ?? "",
    visualDefinition: parsedDef,
    dataSources: options,
  };
}

export async function saveVisualDraft(
  conn: oracledb.Connection,
  versionId: string,
  def: VisualDefinition,
  actorUsername = "admin",
  opts?: { reportId?: string; actor?: ReportActor }
): Promise<VisualCompiledResult> {
  const parsed = VisualDefinitionSchema.safeParse(def);
  if (!parsed.success) {
    throw validationError(parsed.error.issues[0]?.message ?? "Invalid visual definition payload.");
  }

  const editableVersionId = await resolveEditableVersionId(conn, versionId, actorUsername, {
    reportId: opts?.reportId,
    actor: opts?.actor,
  });
  const vRaw = uuidToRaw(editableVersionId);

  const { catalog } = await loadApprovedCatalog(conn);
  const compiled = buildVisualQuery(def, catalog);
  const defJson = JSON.stringify(def);
  const defHash = crypto.createHash("sha256").update(compiled.sql + defJson).digest("hex");

  await conn.execute(
    `UPDATE DZ_REPORT_VERSIONS
     SET REPORT_MODE = 'VISUAL',
         SQL_MODE = 'WRAP',
         SQL_TEXT = :1,
         VISUAL_DEFINITION_JSON = :2,
         DEFAULT_SORT_JSON = :3,
         DEFINITION_HASH = :4
     WHERE VERSION_ID = :5`,
    [compiled.sql, defJson, JSON.stringify(def.defaultSorts), defHash, vRaw]
  );

  // Preserve IS_SENSITIVE / FORMAT_MASK / UI_CONTROL / SOURCE_COLUMN_KEY across draft re-saves
  const existingColsRes = await conn.execute<{ COLUMN_KEY: string; FORMAT_MASK: string | null; IS_SENSITIVE: string }>(
    `SELECT COLUMN_KEY, FORMAT_MASK, IS_SENSITIVE FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1`,
    [vRaw]
  );
  const existingCols = new Map((existingColsRes.rows ?? []).map((r) => [r.COLUMN_KEY.toUpperCase(), r]));

  await conn.execute(`DELETE FROM DZ_REPORT_COLUMNS WHERE VERSION_ID = :1`, [vRaw]);
  for (let i = 0; i < compiled.columns.length; i++) {
    const c = compiled.columns[i]!;
    const prev = existingCols.get(c.columnKey.toUpperCase());
    const { raw } = newUuidRaw();
    await conn.execute(
      `INSERT INTO DZ_REPORT_COLUMNS
       (COLUMN_ID, VERSION_ID, COLUMN_KEY, RESULT_ALIAS, SOURCE_EXPRESSION, DISPLAY_LABEL, DATAX_DATA_TYPE, FORMAT_MASK, IS_SELECTABLE, IS_DEFAULT_OUTPUT, IS_SORTABLE, IS_SENSITIVE, DISPLAY_ORDER)
       VALUES (:1, :2, :3, :4, :5, :6, :7, :8, 'Y', :9, :10, :11, :12)`,
      [
        raw,
        vRaw,
        c.columnKey,
        c.resultAlias,
        c.sourceExpression,
        c.displayLabel,
        c.dataxDataType,
        prev?.FORMAT_MASK ?? null,
        c.isDefaultOutput ? "Y" : "N",
        c.isSortable ? "Y" : "N",
        prev?.IS_SENSITIVE ?? "N",
        i + 1,
      ]
    );
  }

  const existingFfRes = await conn.execute<{ FIELD_KEY: string; SOURCE_COLUMN_KEY: string | null; IS_SENSITIVE: string }>(
    `SELECT FIELD_KEY, SOURCE_COLUMN_KEY, IS_SENSITIVE FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1`,
    [vRaw]
  );
  const existingFfs = new Map((existingFfRes.rows ?? []).map((r) => [r.FIELD_KEY.toUpperCase(), r]));

  await conn.execute(`DELETE FROM DZ_REPORT_FILTER_FIELDS WHERE VERSION_ID = :1`, [vRaw]);
  for (let i = 0; i < compiled.filterFields.length; i++) {
    const f = compiled.filterFields[i]!;
    const prev = existingFfs.get(f.fieldKey.toUpperCase());
    const { raw: ffRaw } = newUuidRaw();
    await conn.execute(
      `INSERT INTO DZ_REPORT_FILTER_FIELDS
       (FILTER_FIELD_ID, VERSION_ID, FIELD_KEY, SOURCE_COLUMN_KEY, DISPLAY_LABEL, EXPRESSION, DATAX_DATA_TYPE, IS_CASE_INSENSITIVE, IS_LARGE_INPUT_ENABLED, IS_SENSITIVE, DISPLAY_ORDER)
       VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)`,
      [
        ffRaw,
        vRaw,
        f.fieldKey,
        prev?.SOURCE_COLUMN_KEY ?? f.fieldKey,
        f.displayLabel,
        f.expression,
        f.dataxDataType,
        f.isCaseInsensitive ? "Y" : "N",
        f.isLargeInputEnabled ? "Y" : "N",
        prev?.IS_SENSITIVE ?? "N",
        i + 1,
      ]
    );
    for (const op of f.allowedOperators) {
      await conn.execute(
        `INSERT INTO DZ_REPORT_FILTER_OPERATORS (FILTER_FIELD_ID, OPERATOR_CODE) VALUES (:1, :2)`,
        [ffRaw, op]
      );
    }
  }

  const existingParamsRes = await conn.execute<{ PARAM_NAME: string; UI_CONTROL: string | null; IS_SENSITIVE: string }>(
    `SELECT PARAM_NAME, UI_CONTROL, IS_SENSITIVE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`,
    [vRaw]
  );
  const existingParams = new Map((existingParamsRes.rows ?? []).map((r) => [r.PARAM_NAME.toUpperCase(), r]));

  await conn.execute(`DELETE FROM DZ_REPORT_PARAMETERS WHERE VERSION_ID = :1`, [vRaw]);
  for (let i = 0; i < def.parameters.length; i++) {
    const p = def.parameters[i]!;
    const cleanParamName = p.paramName.trim();
    const prev = existingParams.get(cleanParamName.toUpperCase());
    const { raw: pRaw } = newUuidRaw();
    await conn.execute(
      `INSERT INTO DZ_REPORT_PARAMETERS
       (PARAMETER_ID, VERSION_ID, PARAM_NAME, DISPLAY_LABEL, DATAX_DATA_TYPE, IS_REQUIRED, IS_MULTI_VALUE, DEFAULT_VALUE, UI_CONTROL, IS_SENSITIVE, DISPLAY_ORDER)
       VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10, :11)`,
      [
        pRaw,
        vRaw,
        cleanParamName,
        p.displayLabel,
        p.dataxDataType,
        p.isRequired ? "Y" : "N",
        p.isMultiValue ? "Y" : "N",
        p.defaultValue,
        prev?.UI_CONTROL ?? null,
        prev?.IS_SENSITIVE ?? "N",
        i + 1,
      ]
    );
  }

  await conn.commit();
  await recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_VERSION_SAVED",
    actorUserId: opts?.actor?.userId ?? null,
    actorUsername,
    targetType: "REPORT_VERSION",
    targetId: editableVersionId,
    detail: { reportId: opts?.reportId ?? null, mode: "VISUAL" },
  });
  return compiled;
}

export async function runVisualTestPreview(
  conn: oracledb.Connection,
  def: VisualDefinition,
  opts?: {
    reportId?: string;
    versionId?: string;
    actor?: ReportActor;
    actorUsername?: string;
    catalog?: ApprovedDataSourceCatalog;
  }
): Promise<{ sql: string; columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }> {
  const parsed = VisualDefinitionSchema.safeParse(def);
  if (!parsed.success) {
    throw validationError(parsed.error.issues[0]?.message ?? "Invalid visual definition payload.");
  }
  if (opts?.actor && opts?.reportId) {
    await authorizeReportEdit(conn, { ...opts.actor, reportId: opts.reportId });
  }
  if (opts?.reportId && opts?.versionId) {
    await assertVersionBelongsToReport(conn, opts.reportId, opts.versionId);
  }
  const catalog = opts?.catalog ?? (await loadApprovedCatalog(conn)).catalog;
  const compiled = buildVisualQuery(def, catalog);
  const previewBinds: Record<string, unknown> = { ...compiled.bindParams };
  for (const p of def.parameters ?? []) {
    if (p.tableAlias && p.columnName && p.paramName.trim()) {
      const pn = p.paramName.trim();
      if (!(pn in previewBinds)) previewBinds[pn] = null;
    }
  }
  conn.callTimeout = 30_000;
  const start = Date.now();
  const res = await conn.execute<Record<string, unknown>>(
    `SELECT * FROM (${compiled.sql}\n) WHERE ROWNUM <= 100`,
    previewBinds as oracledb.BindParameters
  );
  const columns = (res.metaData ?? []).map((m) => m.name);
  const elapsedMs = Date.now() - start;
  // Fire out-of-transaction audit asynchronously so we never acquire a second pool conn inside withReportConnection
  void recordAuditEvent({
    eventCategory: "REPORT",
    eventType: "REPORT_PREVIEW_EXECUTED",
    actorUserId: opts?.actor?.userId ?? null,
    actorUsername: opts?.actorUsername ?? null,
    targetType: "REPORT",
    targetId: opts?.reportId ?? null,
    detail: { mode: "VISUAL", versionId: opts?.versionId ?? null, elapsedMs },
  });
  return {
    sql: compiled.sql,
    columns,
    rows: res.rows ?? [],
    elapsedMs,
  };
}
