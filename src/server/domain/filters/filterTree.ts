import { z } from "zod";
import { OPERATOR_CATALOGUE, type OperatorCode } from "../operators/catalogue.js";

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

const FilterConditionSchema = z.object({
  type: z.literal("condition"),
  fieldKey: z.string().min(1).max(128),
  operator: z.enum(VALID_OPS),
  value: z.unknown().optional(),
  value2: z.unknown().optional(),
});

export const FilterGroupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    type: z.literal("group"),
    logic: z.enum(["AND", "OR"]),
    children: z.array(z.union([FilterConditionSchema, FilterGroupSchema])),
  })
);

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
      if (def.arity !== "NONE" && (child.value === undefined || child.value === null || child.value === "")) {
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
        throw new Error(`Unauthorized or unknown filter field: ${child.fieldKey}`);
      }
      children.push(child);
    } else {
      children.push(authorizeTree(child, allowedFields));
    }
  }
  return { type: "group", logic: node.logic, children };
}
