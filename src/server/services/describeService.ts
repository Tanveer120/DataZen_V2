import type oracledb from "oracledb";
import { validateAdminSql } from "../domain/sqlmode/validator.js";
import { classifyWrappability } from "../domain/sqlmode/classify.js";
import { mapOracleType, listActiveSourceKeys, type DataxDataType } from "../repositories/dataSourceRepo.js";
import { validationError } from "../domain/errors/AppError.js";

export interface DescribedColumn {
  columnName: string;
  oracleDataType: string;
  dataxDataType: DataxDataType;
  isExpression: boolean;
  diffStatus: "NEW" | "REMOVED" | "TYPE_CHANGED" | "UNCHANGED";
}

export interface DescribeResult {
  columns: DescribedColumn[];
  declaredBinds: string[];
  warnings: string[];
  classification: "WRAP-CLEAN" | "WRAP-WITH-CAVEAT";
}

export function computeColumnDiff(
  discovered: Array<{ columnName: string; oracleDataType: string; dataxDataType: DataxDataType; isExpression: boolean }>,
  existing: Array<{ columnKey: string; dataxDataType: DataxDataType }>
): DescribedColumn[] {
  const existingMap = new Map(existing.map((e) => [e.columnKey.toUpperCase(), e.dataxDataType]));
  const discoveredSet = new Set(discovered.map((d) => d.columnName.toUpperCase()));

  const result: DescribedColumn[] = discovered.map((d) => {
    const prevType = existingMap.get(d.columnName.toUpperCase());
    let diffStatus: DescribedColumn["diffStatus"] = "UNCHANGED";
    if (!prevType) diffStatus = "NEW";
    else if (prevType !== d.dataxDataType) diffStatus = "TYPE_CHANGED";
    return { ...d, diffStatus };
  });

  for (const e of existing) {
    if (!discoveredSet.has(e.columnKey.toUpperCase())) {
      result.push({
        columnName: e.columnKey,
        oracleDataType: "REMOVED",
        dataxDataType: e.dataxDataType,
        isExpression: false,
        diffStatus: "REMOVED",
      });
    }
  }

  return result;
}

export async function describeSqlQuery(
  conn: oracledb.Connection,
  sql: string,
  sqlMode: "WRAP" | "PLACEHOLDER",
  existingColumns: Array<{ columnKey: string; dataxDataType: DataxDataType }> = [],
  opts?: { approvedSources?: ReadonlySet<string>; approvedUnqualifiedNames?: ReadonlySet<string> }
): Promise<DescribeResult> {
  const sourceKeys =
    opts?.approvedSources
      ? { qualified: opts.approvedSources, names: opts.approvedUnqualifiedNames }
      : await listActiveSourceKeys(conn);
  const validation = validateAdminSql(sql, sqlMode, {
    approvedSources: sourceKeys.qualified,
    approvedUnqualifiedNames: sourceKeys.names,
  });
  if (!validation.valid) {
    throw validationError(validation.errors.join(" "));
  }

  const wrappability = classifyWrappability(sql);
  const cleanSql = sql.replace(/\/\* DATA(?:X|ZEN)_FILTERS \*\//g, "");
  const wrapped = `SELECT * FROM (${cleanSql}\n) WHERE 1 = 0`;

  const probeBinds: Record<string, null> = {};
  for (const b of validation.declaredBinds) {
    probeBinds[b] = null;
  }

  const res = await conn.execute(wrapped, probeBinds);
  const meta = res.metaData ?? [];

  const discovered = meta.map((m) => {
    const name = String(m.name ?? "");
    const oracleDataType = String((m as { dbTypeName?: string }).dbTypeName ?? "VARCHAR2");
    const isExpression = /[*+\-/()\s]/.test(name) || name.length === 0;
    return {
      columnName: name,
      oracleDataType,
      dataxDataType: mapOracleType(oracleDataType),
      isExpression,
    };
  });

  const warnings = [...validation.warnings, ...wrappability.warnings];
  if (discovered.some((d) => d.isExpression)) {
    warnings.push("One or more columns appear to be unaliased expressions; add explicit AS \"ALIAS\" names.");
  }

  return {
    columns: computeColumnDiff(discovered, existingColumns),
    declaredBinds: validation.declaredBinds,
    warnings,
    classification: wrappability.classification,
  };
}
