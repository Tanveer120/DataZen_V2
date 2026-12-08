import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import type { SortSpec } from "../compiler/compiler.js";
import type { FilterGroup, FilterNode } from "../filters/filterTree.js";
import type { OperatorCode } from "../operators/catalogue.js";

export type CompatibilityStatus = "VALID" | "NEEDS_REVIEW" | "INVALID" | "MIGRATED";

export type CompatibilityIssueKind =
  | "REMOVED_COLUMN"
  | "REMOVED_FILTER_FIELD"
  | "INCOMPATIBLE_OPERATOR"
  | "REMOVED_SORT_COLUMN"
  | "REMOVED_PARAMETER"
  | "MISSING_REQUIRED_PARAMETER"
  | "NO_COLUMNS_REMAINING";

export interface CompatibilityIssue {
  kind: CompatibilityIssueKind;
  target: string;
  message: string;
  autoRepaired: boolean;
}

export interface TemplatePayload {
  selectedColumns: string[];
  filterTree: FilterGroup | null;
  sorts: SortSpec[];
  parameters: Record<string, unknown>;
}

export interface TargetVersionSchema {
  versionId: string;
  columns: Array<{
    columnKey: string;
    isSelectable: boolean;
    isSortable: boolean;
    isDefaultOutput: boolean;
  }>;
  filterFields: Array<{
    fieldKey: string;
    allowedOperators: OperatorCode[];
    dataxDataType: DataxDataType;
  }>;
  parameters: Array<{
    paramName: string;
    isRequired: boolean;
    defaultValue: string | null;
  }>;
}

export interface CompatibilityResult {
  status: CompatibilityStatus;
  issues: CompatibilityIssue[];
  repaired: TemplatePayload;
  targetVersionId: string;
}

function repairFilterNode(
  node: FilterNode,
  fieldMap: Map<string, TargetVersionSchema["filterFields"][number]>,
  issues: CompatibilityIssue[]
): FilterNode | null {
  if (node.type === "condition") {
    const field = fieldMap.get(node.fieldKey);
    if (!field) {
      issues.push({
        kind: "REMOVED_FILTER_FIELD",
        target: node.fieldKey,
        message: `Filter field "${node.fieldKey}" was removed in the current version and dropped from the template.`,
        autoRepaired: true,
      });
      return null;
    }
    if (!field.allowedOperators.includes(node.operator)) {
      issues.push({
        kind: "INCOMPATIBLE_OPERATOR",
        target: `${node.fieldKey}:${node.operator}`,
        message: `Operator "${node.operator}" is no longer allowed on "${node.fieldKey}" and was dropped.`,
        autoRepaired: true,
      });
      return null;
    }
    return node;
  }

  const keptChildren: FilterNode[] = [];
  for (const child of node.children) {
    const repaired = repairFilterNode(child, fieldMap, issues);
    if (repaired) keptChildren.push(repaired);
  }
  return {
    type: "group",
    logic: node.logic,
    children: keptChildren,
  };
}

/**
 * Pure compatibility evaluation between a saved template payload and a target report version schema.
 * Auto-repairs dropped columns, filter fields, operators, sorts, and obsolete parameters.
 * Marks INVALID when no usable output columns remain or a required parameter has no value/default.
 */
export function evaluateTemplateCompatibility(
  payload: TemplatePayload,
  target: TargetVersionSchema,
  sourceVersionId?: string
): CompatibilityResult {
  const issues: CompatibilityIssue[] = [];

  const selectableCols = new Map(
    target.columns.filter((c) => c.isSelectable).map((c) => [c.columnKey, c])
  );
  const sortableCols = new Set(
    target.columns.filter((c) => c.isSortable).map((c) => c.columnKey)
  );
  const fieldMap = new Map(target.filterFields.map((f) => [f.fieldKey, f]));
  const paramMap = new Map(target.parameters.map((p) => [p.paramName, p]));

  // 1. Selected columns
  const keptColumns: string[] = [];
  for (const col of payload.selectedColumns) {
    if (selectableCols.has(col)) {
      keptColumns.push(col);
    } else {
      issues.push({
        kind: "REMOVED_COLUMN",
        target: col,
        message: `Column "${col}" was removed in the current version and deselected.`,
        autoRepaired: true,
      });
    }
  }

  if (payload.selectedColumns.length > 0 && keptColumns.length === 0) {
    issues.push({
      kind: "NO_COLUMNS_REMAINING",
      target: "selectedColumns",
      message: "None of the template's saved output columns exist in the current report version.",
      autoRepaired: false,
    });
  } else if (selectableCols.size === 0) {
    issues.push({
      kind: "NO_COLUMNS_REMAINING",
      target: "selectedColumns",
      message: "The current report version has no selectable output columns.",
      autoRepaired: false,
    });
  }

  // 2. Filter tree
  let repairedTree: FilterGroup | null = null;
  if (payload.filterTree) {
    const repaired = repairFilterNode(payload.filterTree, fieldMap, issues);
    repairedTree = repaired && repaired.type === "group" ? repaired : null;
  }

  // 3. Sorts
  const keptSorts: SortSpec[] = [];
  for (const s of payload.sorts) {
    if (sortableCols.has(s.columnKey)) {
      keptSorts.push(s);
    } else {
      issues.push({
        kind: "REMOVED_SORT_COLUMN",
        target: s.columnKey,
        message: `Sort column "${s.columnKey}" is no longer sortable or was removed.`,
        autoRepaired: true,
      });
    }
  }

  // 4. Parameters
  const repairedParams: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(payload.parameters)) {
    if (paramMap.has(key)) {
      repairedParams[key] = val;
    } else {
      issues.push({
        kind: "REMOVED_PARAMETER",
        target: key,
        message: `Parameter "${key}" was removed in the current version.`,
        autoRepaired: true,
      });
    }
  }

  for (const param of target.parameters) {
    if (!param.isRequired) continue;
    const rawVal = repairedParams[param.paramName];
    const hasValue = rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== "";
    if (!hasValue) {
      if (param.defaultValue !== null && param.defaultValue.trim() !== "") {
        repairedParams[param.paramName] = param.defaultValue;
        issues.push({
          kind: "MISSING_REQUIRED_PARAMETER",
          target: param.paramName,
          message: `New required parameter "${param.paramName}" was populated with its default value.`,
          autoRepaired: true,
        });
      } else {
        issues.push({
          kind: "MISSING_REQUIRED_PARAMETER",
          target: param.paramName,
          message: `New required parameter "${param.paramName}" has no value or default and requires manual input.`,
          autoRepaired: false,
        });
      }
    }
  }

  const hasBlocking = issues.some((i) => !i.autoRepaired);
  let status: CompatibilityStatus;
  if (hasBlocking) {
    status = "INVALID";
  } else if (issues.length > 0) {
    status = "NEEDS_REVIEW";
  } else if (sourceVersionId && sourceVersionId !== target.versionId) {
    status = "MIGRATED";
  } else {
    status = "VALID";
  }

  return {
    status,
    issues,
    repaired: {
      selectedColumns: keptColumns,
      filterTree: repairedTree,
      sorts: keptSorts,
      parameters: repairedParams,
    },
    targetVersionId: target.versionId,
  };
}
