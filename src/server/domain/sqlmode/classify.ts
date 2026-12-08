import { stripStringsAndComments } from "./validator.js";

export interface WrappabilityReport {
  classification: "WRAP-CLEAN" | "WRAP-WITH-CAVEAT";
  warnings: string[];
}

export function classifyWrappability(sql: string): WrappabilityReport {
  const stripped = stripStringsAndComments(sql);
  const warnings: string[] = [];

  if (/\bGROUP\s+BY\b/i.test(stripped) || /\bHAVING\b/i.test(stripped)) {
    warnings.push(
      "Query uses GROUP BY / HAVING: in WRAP mode, user filters apply post-aggregation. Use PLACEHOLDER mode if pre-aggregation filtering is needed."
    );
  }
  if (/\bOVER\s*\(/i.test(stripped)) {
    warnings.push(
      "Query uses analytic/window functions (OVER): Oracle may not push outer predicates into the view, and filters apply after window calculation."
    );
  }
  if (/\bROWNUM\b/i.test(stripped)) {
    warnings.push(
      "Query references ROWNUM: wrapping may alter row numbering or prevent predicate pushdown."
    );
  }
  if (/\bUNION(\s+ALL)?\b/i.test(stripped)) {
    warnings.push(
      "Query uses UNION: ensure all branch column aliases match and test outer filter performance."
    );
  }

  return {
    classification: warnings.length === 0 ? "WRAP-CLEAN" : "WRAP-WITH-CAVEAT",
    warnings,
  };
}
