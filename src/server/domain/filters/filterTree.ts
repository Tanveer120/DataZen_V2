import { z } from "zod";
import { OPERATOR_CATALOGUE, type OperatorCode } from "../operators/catalogue.js";
import { validationError } from "../errors/AppError.js";

export interface FilterCondition {
  type: "condition";
  fieldKey: string;
  operator: OperatorCode;
  value?: unknown;
  value2?: unknown;
}

export interface FilterGroup {
  type: "group";
  logic: "AND" | "OR";
  children: FilterNode[];
}

export type FilterNode = FilterCondition | FilterGroup;

const VALID_OPS = Object.keys(OPERATOR_CATALOGUE) as [OperatorCode, ...OperatorCode[]];

const ScalarValueSchema = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()]);
const FilterValueSchema = z.union([ScalarValueSchema, z.array(ScalarValueSchema).max(1000)]);

const FilterConditionSchema = z.object({
  type: z.literal("condition"),
  fieldKey: z.string().min(1).max(128),
  operator: z.enum(VALID_OPS),
  value: FilterValueSchema.optional(),
  value2: ScalarValueSchema.optional(),
});

export const FilterGroupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    type: z.literal("group"),
    logic: z.enum(["AND", "OR"]),
    children: z.array(z.union([FilterConditionSchema, FilterGroupSchema])).max(100),
  })
);

function checkRawNestingError(node: unknown, depth: number, maxDepth: number, state: { count: number; maxNodes: number }): string | null {
  state.count++;
  if (state.count > state.maxNodes) return `Filter tree exceeds maximum node limit (${state.maxNodes})`;
  if (depth > maxDepth) return `Filter tree exceeds maximum depth (${maxDepth})`;
  if (typeof node === "object" && node !== null && Array.isArray((node as { children?: unknown }).children)) {
    const children = (node as { children: unknown[] }).children;
    if (children.length > state.maxNodes) return `Filter tree exceeds maximum node limit (${state.maxNodes})`;
    for (const c of children) {
      const subErr = checkRawNestingError(c, depth + 1, maxDepth, state);
      if (subErr) return subErr;
    }
  }
  return null;
}

export function validateTreeLimits(node: FilterNode, maxDepth = 5, maxNodes = 100): void {
  let count = 0;
  function walk(n: FilterNode, depth: number): void {
    count++;
    if (count > maxNodes) throw new Error(`Filter tree exceeds maximum node limit (${maxNodes})`);
    if (depth > maxDepth) throw new Error(`Filter tree exceeds maximum depth (${maxDepth})`);
    if (n.type === "group") {
      for (const child of n.children) walk(child, depth + 1);
    }
  }
  walk(node, 1);
}

export function pruneTree(node: FilterNode): FilterGroup | null {
  if (node.type === "condition") {
    return { type: "group", logic: "AND", children: [node] };
  }
  const prunedChildren: FilterNode[] = [];
  for (const child of node.children) {
    if (child.type === "condition") {
      const def = OPERATOR_CATALOGUE[child.operator];
      if (!def) continue;
      const isBlank = (v: unknown) =>
        v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
      if (def.arity !== "NONE" && isBlank(child.value)) {
        continue;
      }
      if (def.arity === "TWO" && isBlank(child.value2)) {
        continue;
      }
      prunedChildren.push(child);
    } else {
      const sub = pruneTree(child);
      if (sub && sub.children.length > 0) prunedChildren.push(sub);
    }
  }
  return prunedChildren.length > 0 ? { type: "group", logic: node.logic, children: prunedChildren } : null;
}

export function authorizeTree(node: FilterGroup, allowedFields: Set<string>): FilterGroup {
  const children: FilterNode[] = [];
  for (const child of node.children) {
    if (child.type === "condition") {
      if (!allowedFields.has(child.fieldKey)) {
        throw validationError(`Unauthorized or unknown filter field: ${child.fieldKey}`);
      }
      children.push(child);
    } else {
      children.push(authorizeTree(child, allowedFields));
    }
  }
  return { type: "group", logic: node.logic, children };
}

/**
 * Enforce raw depth/node bounds BEFORE Zod parsing (prevents stack/heap DoS),
 * parse strictly as scalar values, prune empty nodes, and verify fieldKeys.
 */
export function validateAndNormalizeFilterTree(
  raw: unknown,
  allowedFields?: Set<string>,
  limits?: { maxDepth?: number; maxNodes?: number }
): FilterGroup | null {
  if (raw === null || raw === undefined) return null;
  const maxDepth = limits?.maxDepth ?? 5;
  const maxNodes = limits?.maxNodes ?? 100;
  const nestingErr = checkRawNestingError(raw, 1, maxDepth, { count: 0, maxNodes });
  if (nestingErr) {
    throw validationError(nestingErr);
  }
  let parsed: FilterGroup;
  try {
    parsed = FilterGroupSchema.parse(raw);
  } catch (err) {
    throw validationError(err instanceof Error ? err.message : "Invalid filter tree structure.");
  }
  try {
    validateTreeLimits(parsed, maxDepth, maxNodes);
  } catch (err) {
    throw validationError(err instanceof Error ? err.message : "Filter tree exceeds complexity limits.");
  }
  const pruned = pruneTree(parsed);
  if (!pruned) return null;
  return allowedFields ? authorizeTree(pruned, allowedFields) : pruned;
}
