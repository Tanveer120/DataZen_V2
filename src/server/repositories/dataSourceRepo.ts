import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";

export type DataxDataType = "TEXT" | "NUMBER" | "DATE" | "CLOB";

export interface DataSourceRow {
  sourceId: string;
  oracleOwner: string;
  oracleName: string;
  objectType: string;
  displayName: string;
  description: string | null;
  isActive: boolean;
  lastIntrospectAt: Date | null;
}

export interface DataSourceColumnRow {
  dsColumnId: string;
  columnName: string;
  oracleDataType: string;
  dataxDataType: DataxDataType;
  isNullable: boolean;
  columnOrder: number;
}

export interface AvailableOracleObject {
  owner: string;
  objectName: string;
  objectType: string;
}

export function mapOracleType(oracleType: string): DataxDataType {
  const upper = oracleType.toUpperCase();
  if (upper.includes("NUMBER") || upper.includes("FLOAT") || upper.includes("BINARY_")) return "NUMBER";
  if (upper.includes("DATE") || upper.includes("TIMESTAMP")) return "DATE";
  if (upper.includes("CLOB") || upper === "LONG") return "CLOB";
  return "TEXT";
}

export async function listActiveSourceKeys(
  conn: oracledb.Connection
): Promise<{ qualified: Set<string>; names: Set<string> }> {
  const res = await conn.execute<{ ORACLE_OWNER: string; ORACLE_NAME: string }>(
    `SELECT ORACLE_OWNER, ORACLE_NAME FROM DZ_DATA_SOURCES WHERE IS_ACTIVE = 'Y'`
  );
  const qualified = new Set<string>();
  const names = new Set<string>();
  for (const r of res.rows ?? []) {
    const owner = String(r.ORACLE_OWNER ?? "").trim().toUpperCase();
    const name = String(r.ORACLE_NAME ?? "").trim().toUpperCase();
    if (owner && name) {
      qualified.add(`${owner}.${name}`);
      names.add(name);
    }
  }
  return { qualified, names };
}

export async function listRegistered(conn: oracledb.Connection): Promise<DataSourceRow[]> {
  const res = await conn.execute<{
    SOURCE_ID: Buffer;
    ORACLE_OWNER: string;
    ORACLE_NAME: string;
    OBJECT_TYPE: string;
    DISPLAY_NAME: string;
    DESCRIPTION: string | null;
    IS_ACTIVE: string;
    LAST_INTROSPECT_AT: Date | null;
  }>(`SELECT * FROM DZ_DATA_SOURCES ORDER BY DISPLAY_NAME`);
  return (res.rows ?? []).map((r) => ({
    sourceId: rawToUuid(r.SOURCE_ID),
    oracleOwner: r.ORACLE_OWNER,
    oracleName: r.ORACLE_NAME,
    objectType: r.OBJECT_TYPE,
    displayName: r.DISPLAY_NAME,
    description: r.DESCRIPTION,
    isActive: r.IS_ACTIVE === "Y",
    lastIntrospectAt: r.LAST_INTROSPECT_AT,
  }));
}

export async function findById(conn: oracledb.Connection, sourceId: string): Promise<DataSourceRow | null> {
  const res = await conn.execute<{
    SOURCE_ID: Buffer;
    ORACLE_OWNER: string;
    ORACLE_NAME: string;
    OBJECT_TYPE: string;
    DISPLAY_NAME: string;
    DESCRIPTION: string | null;
    IS_ACTIVE: string;
    LAST_INTROSPECT_AT: Date | null;
  }>(`SELECT * FROM DZ_DATA_SOURCES WHERE SOURCE_ID = :1`, [uuidToRaw(sourceId)]);
  const r = res.rows?.[0];
  if (!r) return null;
  return {
    sourceId: rawToUuid(r.SOURCE_ID),
    oracleOwner: r.ORACLE_OWNER,
    oracleName: r.ORACLE_NAME,
    objectType: r.OBJECT_TYPE,
    displayName: r.DISPLAY_NAME,
    description: r.DESCRIPTION,
    isActive: r.IS_ACTIVE === "Y",
    lastIntrospectAt: r.LAST_INTROSPECT_AT,
  };
}

export async function findByOwnerAndName(
  conn: oracledb.Connection,
  owner: string,
  name: string
): Promise<DataSourceRow | null> {
  const res = await conn.execute<{
    SOURCE_ID: Buffer;
    ORACLE_OWNER: string;
    ORACLE_NAME: string;
    OBJECT_TYPE: string;
    DISPLAY_NAME: string;
    DESCRIPTION: string | null;
    IS_ACTIVE: string;
    LAST_INTROSPECT_AT: Date | null;
  }>(
    `SELECT * FROM DZ_DATA_SOURCES
     WHERE UPPER(ORACLE_OWNER) = UPPER(:1) AND UPPER(ORACLE_NAME) = UPPER(:2)`,
    [owner, name]
  );
  const r = res.rows?.[0];
  if (!r) return null;
  return {
    sourceId: rawToUuid(r.SOURCE_ID),
    oracleOwner: r.ORACLE_OWNER,
    oracleName: r.ORACLE_NAME,
    objectType: r.OBJECT_TYPE,
    displayName: r.DISPLAY_NAME,
    description: r.DESCRIPTION,
    isActive: r.IS_ACTIVE === "Y",
    lastIntrospectAt: r.LAST_INTROSPECT_AT,
  };
}

export async function listAvailableObjects(conn: oracledb.Connection): Promise<AvailableOracleObject[]> {
  const res = await conn.execute<{ OWNER: string; OBJECT_NAME: string; OBJECT_TYPE: string }>(
    `SELECT DISTINCT o.OWNER, o.OBJECT_NAME, o.OBJECT_TYPE
     FROM ALL_OBJECTS o
     WHERE o.OBJECT_TYPE IN ('VIEW', 'TABLE')
       AND o.OWNER <> USER
       AND o.OWNER NOT IN ('SYS', 'SYSTEM', 'XDB', 'CTXSYS', 'MDSYS', 'ORDSYS', 'OUTLN', 'DBSNMP', 'APPQOSSYS', 'WMSYS', 'OLAPSYS', 'GSMADMIN_INTERNAL', 'LBACSYS', 'AUDSYS', 'DVSYS', 'OJVMSYS', 'ORDDATA', 'ORDPLUGINS', 'SI_INFORMTN_SCHEMA', 'DIP', 'XS$NULL')
       AND o.OWNER NOT LIKE 'APEX_%'
       AND o.OWNER NOT LIKE 'FLOWS_%'
       AND o.OBJECT_NAME NOT LIKE 'DZ_%'
       AND o.OBJECT_NAME NOT LIKE 'DBA_%'
       AND o.OBJECT_NAME NOT LIKE 'ALL_%'
       AND o.OBJECT_NAME NOT LIKE 'USER_%'
       AND o.OBJECT_NAME NOT LIKE 'V$%'
       AND o.OBJECT_NAME NOT LIKE 'GV$%'
       AND o.OBJECT_NAME NOT LIKE 'CDB_%'
       AND o.OBJECT_NAME NOT LIKE 'BIN$%'
       AND o.OBJECT_NAME NOT LIKE 'X$%'
       AND EXISTS (
         SELECT 1 FROM ALL_TAB_PRIVS p
         WHERE p.TABLE_SCHEMA = o.OWNER
           AND p.TABLE_NAME = o.OBJECT_NAME
           AND p.PRIVILEGE = 'SELECT'
       )
       AND NOT EXISTS (
         SELECT 1 FROM DZ_DATA_SOURCES ds
         WHERE UPPER(ds.ORACLE_OWNER) = UPPER(o.OWNER)
           AND UPPER(ds.ORACLE_NAME) = UPPER(o.OBJECT_NAME)
       )
     ORDER BY o.OWNER, o.OBJECT_NAME
     FETCH NEXT 200 ROWS ONLY`
  );
  return (res.rows ?? []).map((r) => ({
    owner: r.OWNER,
    objectName: r.OBJECT_NAME,
    objectType: r.OBJECT_TYPE,
  }));
}

export async function introspectOracleColumns(
  conn: oracledb.Connection,
  owner: string,
  objectName: string
): Promise<Array<{ columnName: string; oracleDataType: string; dataxDataType: DataxDataType; isNullable: boolean; columnOrder: number }>> {
  const res = await conn.execute<{
    COLUMN_NAME: string;
    DATA_TYPE: string;
    NULLABLE: string;
    COLUMN_ID: number;
  }>(
    `SELECT COLUMN_NAME, DATA_TYPE, NULLABLE, COLUMN_ID
     FROM ALL_TAB_COLUMNS
     WHERE UPPER(OWNER) = UPPER(:1) AND UPPER(TABLE_NAME) = UPPER(:2)
     ORDER BY COLUMN_ID`,
    [owner, objectName]
  );
  return (res.rows ?? []).map((c) => ({
    columnName: c.COLUMN_NAME,
    oracleDataType: c.DATA_TYPE,
    dataxDataType: mapOracleType(c.DATA_TYPE),
    isNullable: c.NULLABLE === "Y",
    columnOrder: c.COLUMN_ID,
  }));
}

export async function insertDataSource(
  conn: oracledb.Connection,
  input: {
    oracleOwner: string;
    oracleName: string;
    objectType: string;
    displayName: string;
    description?: string;
    createdBy: string;
  }
): Promise<string> {
  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_DATA_SOURCES (
       SOURCE_ID, ORACLE_OWNER, ORACLE_NAME, OBJECT_TYPE, DISPLAY_NAME, DESCRIPTION, IS_ACTIVE, LAST_INTROSPECT_AT, CREATED_BY
     ) VALUES (:1, :2, :3, :4, :5, :6, 'Y', SYSTIMESTAMP, :7)`,
    [raw, input.oracleOwner.toUpperCase(), input.oracleName.toUpperCase(), input.objectType, input.displayName, input.description ?? null, input.createdBy]
  );
  return uuid;
}

export async function replaceColumns(
  conn: oracledb.Connection,
  sourceId: string,
  cols: Array<{ columnName: string; oracleDataType: string; dataxDataType: DataxDataType; isNullable: boolean; columnOrder: number }>
): Promise<void> {
  const srcRaw = uuidToRaw(sourceId);
  await conn.execute(`DELETE FROM DZ_DATA_SOURCE_COLUMNS WHERE SOURCE_ID = :1`, [srcRaw]);
  for (const col of cols) {
    const { raw: colId } = newUuidRaw();
    await conn.execute(
      `INSERT INTO DZ_DATA_SOURCE_COLUMNS (
         DS_COLUMN_ID, SOURCE_ID, COLUMN_NAME, ORACLE_DATA_TYPE, DATAX_DATA_TYPE, IS_NULLABLE, COLUMN_ORDER
       ) VALUES (:1, :2, :3, :4, :5, :6, :7)`,
      [colId, srcRaw, col.columnName, col.oracleDataType, col.dataxDataType, col.isNullable ? "Y" : "N", col.columnOrder]
    );
  }
  await conn.execute(`UPDATE DZ_DATA_SOURCES SET LAST_INTROSPECT_AT = SYSTIMESTAMP WHERE SOURCE_ID = :1`, [srcRaw]);
}

export async function listColumns(conn: oracledb.Connection, sourceId: string): Promise<DataSourceColumnRow[]> {
  const res = await conn.execute<{
    DS_COLUMN_ID: Buffer;
    COLUMN_NAME: string;
    ORACLE_DATA_TYPE: string;
    DATAX_DATA_TYPE: DataxDataType;
    IS_NULLABLE: string;
    COLUMN_ORDER: number;
  }>(`SELECT * FROM DZ_DATA_SOURCE_COLUMNS WHERE SOURCE_ID = :1 ORDER BY COLUMN_ORDER`, [uuidToRaw(sourceId)]);
  return (res.rows ?? []).map((r) => ({
    dsColumnId: rawToUuid(r.DS_COLUMN_ID),
    columnName: r.COLUMN_NAME,
    oracleDataType: r.ORACLE_DATA_TYPE,
    dataxDataType: r.DATAX_DATA_TYPE,
    isNullable: r.IS_NULLABLE === "Y",
    columnOrder: r.COLUMN_ORDER,
  }));
}

export async function setActive(conn: oracledb.Connection, sourceId: string, active: boolean): Promise<void> {
  await conn.execute(`UPDATE DZ_DATA_SOURCES SET IS_ACTIVE = :1 WHERE SOURCE_ID = :2`, [
    active ? "Y" : "N",
    uuidToRaw(sourceId),
  ]);
}
