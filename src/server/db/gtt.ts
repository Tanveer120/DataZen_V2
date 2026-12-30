import oracledb from "oracledb";
import { validationError } from "../domain/errors/AppError.js";
import { parseMultiValueItems, type GttParamRef } from "../domain/compiler/compiler.js";
import type { DataxDataType } from "../repositories/dataSourceRepo.js";

const BATCH_SIZE = 5000;
const INLINE_MULTI_VALUE_LIMIT = 1000;
const MAX_GTT_MULTI_VALUE_LIMIT = 100_000;

export async function loadTextGtt(
  conn: oracledb.Connection,
  executionId: string,
  setRef: string,
  values: string[]
): Promise<number> {
  for (const v of values) {
    if (v.length === 0) {
      throw validationError("Multi-value text list cannot contain empty values.");
    }
    if (Buffer.byteLength(v, "utf8") > 4000) {
      throw validationError("Multi-value text item exceeds the 4000-byte Oracle limit.");
    }
  }
  let inserted = 0;
  for (let i = 0; i < values.length; i += BATCH_SIZE) {
    const chunk = values.slice(i, i + BATCH_SIZE).map((v) => [executionId, setRef, v]);
    await conn.executeMany(
      `INSERT INTO DZ_TMP_TEXT (EXECUTION_ID, SET_REF, VAL) VALUES (:1, :2, :3)`,
      chunk,
      {
        bindDefs: [
          { type: oracledb.STRING, maxSize: 64 },
          { type: oracledb.STRING, maxSize: 64 },
          { type: oracledb.STRING, maxSize: 4000 },
        ],
      }
    );
    inserted += chunk.length;
  }
  return inserted;
}

export async function loadNumberGtt(
  conn: oracledb.Connection,
  executionId: string,
  setRef: string,
  values: number[]
): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < values.length; i += BATCH_SIZE) {
    const chunk = values.slice(i, i + BATCH_SIZE).map((v) => [executionId, setRef, v]);
    await conn.executeMany(
      `INSERT INTO DZ_TMP_NUMBER (EXECUTION_ID, SET_REF, VAL) VALUES (:1, :2, :3)`,
      chunk,
      {
        bindDefs: [
          { type: oracledb.STRING, maxSize: 64 },
          { type: oracledb.STRING, maxSize: 64 },
          { type: oracledb.NUMBER },
        ],
      }
    );
    inserted += chunk.length;
  }
  return inserted;
}

export async function truncateSessionGtts(conn: oracledb.Connection, executionId: string): Promise<void> {
  await conn.execute(`DELETE FROM DZ_TMP_TEXT WHERE EXECUTION_ID = :1`, [executionId]);
  await conn.execute(`DELETE FROM DZ_TMP_NUMBER WHERE EXECUTION_ID = :1`, [executionId]);
  await conn.execute(`DELETE FROM DZ_TMP_DATE WHERE EXECUTION_ID = :1`, [executionId]);
  await conn.commit();
}

export async function truncateSessionGttsOrDestroy(
  conn: oracledb.Connection,
  executionId: string,
  onDirty: (c: oracledb.Connection) => void
): Promise<void> {
  try {
    await truncateSessionGtts(conn, executionId);
  } catch {
    onDirty(conn);
  }
}

export async function prepareLargeMultiValueGtts(
  conn: oracledb.Connection,
  executionId: string,
  parameters: Record<string, unknown>,
  paramDefs: Array<{ paramName: string; isMultiValue: boolean; dataxDataType: DataxDataType }>
): Promise<Record<string, GttParamRef>> {
  const gttParams: Record<string, GttParamRef> = {};
  for (const p of paramDefs) {
    if (!p.isMultiValue) continue;
    const items = parseMultiValueItems(parameters[p.paramName]);
    if (items.length <= INLINE_MULTI_VALUE_LIMIT) continue;
    if (items.length > MAX_GTT_MULTI_VALUE_LIMIT) {
      throw validationError(
        `Multi-value parameter "${p.paramName}" exceeds maximum of ${MAX_GTT_MULTI_VALUE_LIMIT} values.`
      );
    }

    const setRef = p.paramName.slice(0, 64);
    if (p.dataxDataType === "NUMBER") {
      const nums = items.map((v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) {
          throw validationError(`Multi-value parameter "${p.paramName}" contains a non-numeric value: "${String(v)}".`);
        }
        return n;
      });
      await loadNumberGtt(conn, executionId, setRef, nums);
      gttParams[p.paramName] = { table: "DZ_TMP_NUMBER", executionId, setRef };
    } else {
      await loadTextGtt(
        conn,
        executionId,
        setRef,
        items.map((v) => String(v))
      );
      gttParams[p.paramName] = { table: "DZ_TMP_TEXT", executionId, setRef };
    }
  }
  return gttParams;
}
