import { isValidIdentifier } from "../compiler/binds.js";
import { validationError } from "../errors/AppError.js";
import { MAX_VISUAL_JOINS } from "./aliases.js";
import type { ApprovedDataSourceCatalog, VisualDefinition } from "./schema.js";

export function validateJoins(def: VisualDefinition, catalog: ApprovedDataSourceCatalog): void {
  if (!catalog) {
    throw validationError("Approved data source catalog is required.");
  }
  if (def.joins.length > MAX_VISUAL_JOINS) {
    throw validationError(`Visual reports support at most ${MAX_VISUAL_JOINS} joins.`);
  }

  const declaredAliases = new Map<string, string>();
  declaredAliases.set(def.baseTable.alias, def.baseTable.sourceId);

  const baseEntry = catalog.get(def.baseTable.sourceId);
  if (!baseEntry) {
    throw validationError(`Base data source "${def.baseTable.sourceId}" is not an approved active data source.`);
  }

  for (const join of def.joins) {
    if (join.joinType !== "INNER" && join.joinType !== "LEFT" && join.joinType !== "WHERE_EQUI") {
      throw validationError(
        `Unsupported join type "${join.joinType}". Only INNER, LEFT, and WHERE_EQUI equi-joins are allowed.`
      );
    }

    if (!declaredAliases.has(join.leftAlias)) {
      throw validationError(
        `Join leftAlias "${join.leftAlias}" is not declared prior to "${join.rightAlias}" (cycle or forward reference).`
      );
    }

    if (join.leftAlias === join.rightAlias || declaredAliases.has(join.rightAlias)) {
      throw validationError(`Join cycle detected on alias "${join.rightAlias}".`);
    }

    if (!isValidIdentifier(join.leftColumn) || !isValidIdentifier(join.rightColumn)) {
      throw validationError("Join columns must be valid Oracle identifiers.");
    }

    if (catalog) {
      const leftSourceId = declaredAliases.get(join.leftAlias)!;
      const leftDs = catalog.get(leftSourceId);
      const rightDs = catalog.get(join.rightSourceId);
      if (!leftDs || !rightDs) {
        throw validationError("Joined data source is not an approved active data source.");
      }
      const leftColType = leftDs.columns.get(join.leftColumn.toUpperCase());
      const rightColType = rightDs.columns.get(join.rightColumn.toUpperCase());
      if (!leftColType) {
        throw validationError(`Left join column "${join.leftColumn}" does not exist on ${leftDs.oracleName}.`);
      }
      if (!rightColType) {
        throw validationError(`Right join column "${join.rightColumn}" does not exist on ${rightDs.oracleName}.`);
      }
      if (leftColType === "CLOB" || rightColType === "CLOB") {
        throw validationError("CLOB columns cannot be used in join conditions.");
      }
    }

    declaredAliases.set(join.rightAlias, join.rightSourceId);
  }
}
