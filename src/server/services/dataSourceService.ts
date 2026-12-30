import type oracledb from "oracledb";
import { z } from "zod";
import { AppError, notFoundError, validationError } from "../domain/errors/AppError.js";
import { isRegistrableObject } from "../domain/datasources/allowlist.js";
import { getEnv } from "../config/env.js";
import * as dsRepo from "../repositories/dataSourceRepo.js";
import { recordAuditEvent } from "./auditService.js";

export { isRegistrableObject };

const RegisterMetaSchema = z.object({
  displayName: z.string().trim().min(1, "Display name is required").max(120, "Display name must be at most 120 characters"),
  description: z.string().trim().max(500, "Description must be at most 500 characters").optional(),
});

export async function registerDataSource(
  conn: oracledb.Connection,
  input: { oracleOwner: string; oracleName: string; displayName: string; description?: string; actorUsername: string }
): Promise<{ sourceId: string; columnCount: number }> {
  const env = getEnv();
  const check = isRegistrableObject(input.oracleOwner, input.oracleName, env.ORACLE_USER);
  if (!check.ok) {
    throw validationError(check.reason);
  }
  const { owner, name } = check;

  const metaParsed = RegisterMetaSchema.safeParse({
    displayName: input.displayName ?? "",
    description: input.description,
  });
  if (!metaParsed.success) {
    throw validationError(metaParsed.error.issues[0]?.message ?? "Invalid data source metadata");
  }

  const existing = await dsRepo.findByOwnerAndName(conn, owner, name);
  if (existing) {
    throw new AppError(
      "CONFLICT",
      "DATA_SOURCE_EXISTS",
      `Data source ${owner}.${name} is already registered.`,
      409
    );
  }

  // Verify actual Oracle visibility before registering
  const cols = await dsRepo.introspectOracleColumns(conn, owner, name);
  if (cols.length === 0) {
    throw validationError(`Object ${owner}.${name} is not visible to the reporting database account or has no columns`);
  }

  let objectType = "VIEW";
  try {
    const typeRes = await conn.execute<{ OBJECT_TYPE: string }>(
      `SELECT OBJECT_TYPE FROM ALL_OBJECTS WHERE UPPER(OWNER) = UPPER(:1) AND UPPER(OBJECT_NAME) = UPPER(:2) AND OBJECT_TYPE IN ('VIEW', 'TABLE') FETCH FIRST 1 ROWS ONLY`,
      [owner, name]
    );
    if (typeRes.rows?.[0]?.OBJECT_TYPE === "TABLE") objectType = "TABLE";
  } catch {
    // Keep VIEW fallback when ALL_OBJECTS lookup is mocked or restricted
  }

  let sourceId: string;
  try {
    sourceId = await dsRepo.insertDataSource(conn, {
      oracleOwner: owner,
      oracleName: name,
      objectType,
      displayName: metaParsed.data.displayName,
      description: metaParsed.data.description,
      createdBy: input.actorUsername,
    });
  } catch (err) {
    if ((err as { errorNum?: number })?.errorNum === 1) {
      throw new AppError("CONFLICT", "DATA_SOURCE_EXISTS", `Data source ${owner}.${name} is already registered.`, 409);
    }
    throw err;
  }
  await dsRepo.replaceColumns(conn, sourceId, cols);
  await conn.commit();

  await recordAuditEvent({
    eventCategory: "ADMIN",
    eventType: "ADMIN_DATASOURCE_REGISTERED",
    actorUsername: input.actorUsername,
    targetType: "DATA_SOURCE",
    targetId: sourceId,
    targetLabel: `${owner}.${name}`,
    detail: { displayName: metaParsed.data.displayName, columnCount: cols.length },
  });

  return { sourceId, columnCount: cols.length };
}

export async function reintrospectDataSource(
  conn: oracledb.Connection,
  sourceId: string,
  actorUsername = "admin"
): Promise<{ added: string[]; removed: string[]; total: number }> {
  const ds = await dsRepo.findById(conn, sourceId);
  if (!ds) throw notFoundError("Data source not found");

  const env = getEnv();
  const check = isRegistrableObject(ds.oracleOwner, ds.oracleName, env.ORACLE_USER);
  if (!check.ok) {
    throw validationError(check.reason);
  }

  const prevCols = await dsRepo.listColumns(conn, sourceId);
  const nextCols = await dsRepo.introspectOracleColumns(conn, ds.oracleOwner, ds.oracleName);
  if (nextCols.length === 0) {
    throw validationError(`Object ${ds.oracleOwner}.${ds.oracleName} is no longer readable`);
  }

  const prevSet = new Set(prevCols.map((c) => c.columnName));
  const nextSet = new Set(nextCols.map((c) => c.columnName));
  const added = nextCols.filter((c) => !prevSet.has(c.columnName)).map((c) => c.columnName);
  const removed = prevCols.filter((c) => !nextSet.has(c.columnName)).map((c) => c.columnName);

  await dsRepo.replaceColumns(conn, sourceId, nextCols);
  await conn.commit();

  await recordAuditEvent({
    eventCategory: "ADMIN",
    eventType: "ADMIN_DATASOURCE_REGISTERED",
    actorUsername,
    targetType: "DATA_SOURCE",
    targetId: sourceId,
    targetLabel: `${ds.oracleOwner}.${ds.oracleName}`,
    detail: { action: "reintrospect", total: nextCols.length, addedCount: added.length, removedCount: removed.length },
  });

  return { added, removed, total: nextCols.length };
}
