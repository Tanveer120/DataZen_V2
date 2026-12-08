import type { DataxDataType } from "../../repositories/dataSourceRepo.js";

export type OperatorCode =
  | "EQ"
  | "NEQ"
  | "GT"
  | "GTE"
  | "LT"
  | "LTE"
  | "BETWEEN"
  | "IN"
  | "NOT_IN"
  | "LIKE"
  | "NOT_LIKE"
  | "STARTS_WITH"
  | "ENDS_WITH"
  | "IS_NULL"
  | "IS_NOT_NULL"
  | "LARGE_LIST";

export interface OperatorDef {
  code: OperatorCode;
  label: string;
  arity: "NONE" | "ONE" | "TWO" | "LIST";
  legalTypes: DataxDataType[];
}

export const OPERATOR_CATALOGUE: Record<OperatorCode, OperatorDef> = {
  EQ: { code: "EQ", label: "Equals", arity: "ONE", legalTypes: ["TEXT", "NUMBER", "DATE"] },
  NEQ: { code: "NEQ", label: "Not equals", arity: "ONE", legalTypes: ["TEXT", "NUMBER", "DATE"] },
  GT: { code: "GT", label: "Greater than", arity: "ONE", legalTypes: ["NUMBER", "DATE"] },
  GTE: { code: "GTE", label: "Greater or equal", arity: "ONE", legalTypes: ["NUMBER", "DATE"] },
  LT: { code: "LT", label: "Less than", arity: "ONE", legalTypes: ["NUMBER", "DATE"] },
  LTE: { code: "LTE", label: "Less or equal", arity: "ONE", legalTypes: ["NUMBER", "DATE"] },
  BETWEEN: { code: "BETWEEN", label: "Between", arity: "TWO", legalTypes: ["NUMBER", "DATE"] },
  IN: { code: "IN", label: "In list", arity: "LIST", legalTypes: ["TEXT", "NUMBER"] },
  NOT_IN: { code: "NOT_IN", label: "Not in list", arity: "LIST", legalTypes: ["TEXT", "NUMBER"] },
  LIKE: { code: "LIKE", label: "Contains", arity: "ONE", legalTypes: ["TEXT", "CLOB"] },
  NOT_LIKE: { code: "NOT_LIKE", label: "Does not contain", arity: "ONE", legalTypes: ["TEXT", "CLOB"] },
  STARTS_WITH: { code: "STARTS_WITH", label: "Starts with", arity: "ONE", legalTypes: ["TEXT"] },
  ENDS_WITH: { code: "ENDS_WITH", label: "Ends with", arity: "ONE", legalTypes: ["TEXT"] },
  IS_NULL: { code: "IS_NULL", label: "Is empty", arity: "NONE", legalTypes: ["TEXT", "NUMBER", "DATE", "CLOB"] },
  IS_NOT_NULL: { code: "IS_NOT_NULL", label: "Is not empty", arity: "NONE", legalTypes: ["TEXT", "NUMBER", "DATE", "CLOB"] },
  LARGE_LIST: { code: "LARGE_LIST", label: "In large list (GTT)", arity: "ONE", legalTypes: ["TEXT", "NUMBER", "DATE"] },
};

export function escapeLikeWildcards(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}
