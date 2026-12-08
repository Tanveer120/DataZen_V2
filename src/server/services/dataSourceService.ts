import type oracledb from "oracledb";
import { notFoundError, validationError } from "../domain/errors/AppError.js";
import * as dsRepo from "../repositories/dataSourceRepo.js";

export async function registerDataSource(
  conn: oracledb.Connection,
  input: { oracleOwner: string; oracleName: string; displayName: string; description?: string; actorUsername: string }
): Promise<{ sourceId: string; columnCount: number }> {
  const owner = input.oracleOwner.trim().toUpperCase();
  const name = input.oracleName.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_$#]{0,127}$/.test(owner) || !/^[A-Z][A-Z0-9_$#]{0,127}$/.test(name)) {
    throw validationError("Invalid Oracle owner or object name");
  }

  // Verify actual Oracle visibility before registering
  const cols = await dsRepo.introspectOracleColumns(conn, owner, name);
  if (cols.length === 0) {
    throw validationError(`Object ${owner}.${name} is not visible to DZAPP or has no columns`);
  }

  const sourceId = await dsRepo.insertDataSource(conn, {
    oracleOwner: owner,
    oracleName: name,
    objectType: "VIEW",
    displayName: input.displayName.trim(),
    description: input.description,
    createdBy: input.actorUsername,
  });
  await dsRepo.replaceColumns(conn, sourceId, cols);
  await conn.commit();

  return { sourceId, columnCount: cols.length };
}

export async function reintrospectDataSource(
  conn: oracledb.Connection,
  sourceId: string
): Promise<{ added: string[]; removed: string[]; total: number }> {
  const ds = await dsRepo.findById(conn, sourceId);
  if (!ds) throw notFoundError("Data source not found");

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

  return { added, removed, total: nextCols.length };
}
