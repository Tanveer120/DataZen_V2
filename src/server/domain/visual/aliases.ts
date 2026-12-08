import { validationError } from "../errors/AppError.js";
import type { VisualDefinition } from "./schema.js";

export const MAX_VISUAL_JOINS = 3;

export function allocateAlias(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index > MAX_VISUAL_JOINS) {
    throw validationError(`Alias index ${index} out of range (0..${MAX_VISUAL_JOINS}).`);
  }
  return `T${index}`;
}

export function validateAliases(def: VisualDefinition): Set<string> {
  if (def.joins.length > MAX_VISUAL_JOINS) {
    throw validationError(`Visual reports support at most ${MAX_VISUAL_JOINS} joins.`);
  }
  if (def.baseTable.alias !== "T0") {
    throw validationError(`Base table alias must be T0 (received "${def.baseTable.alias}").`);
  }

  const seen = new Set<string>(["T0"]);
  def.joins.forEach((join, idx) => {
    const expected = allocateAlias(idx + 1);
    if (join.rightAlias !== expected) {
      throw validationError(`Join #${idx + 1} rightAlias must be ${expected} (received "${join.rightAlias}").`);
    }
    if (seen.has(join.rightAlias)) {
      throw validationError(`Duplicate table alias "${join.rightAlias}".`);
    }
    seen.add(join.rightAlias);
  });

  return seen;
}
