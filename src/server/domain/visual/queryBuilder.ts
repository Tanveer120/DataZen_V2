import { BindCollector, isValidIdentifier, quoteIdentifier } from "../compiler/binds.js";
import { isRegistrableObject } from "../datasources/allowlist.js";
import { validationError } from "../errors/AppError.js";
import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import { OPERATOR_CATALOGUE, type OperatorCode } from "../operators/catalogue.js";
import { validateAliases } from "./aliases.js";
import { validateJoins } from "./joins.js";
import {
  VisualDefinitionSchema,
  type ApprovedDataSourceCatalog,
  type VisualAggregation,
  type VisualDefinition,
} from "./schema.js";

export interface VisualCompiledResult {
  sql: string;
  bindParams: Record<string, unknown>;
  columns: Array<{
    columnKey: string;
    resultAlias: string;
    sourceExpression: string;
    displayLabel: string;
    dataxDataType: DataxDataType;
    isSelectable: boolean;
    isDefaultOutput: boolean;
    isSortable: boolean;
  }>;
  filterFields: Array<{
    fieldKey: string;
    displayLabel: string;
    expression: string;
    dataxDataType: DataxDataType;
    isCaseInsensitive: boolean;
    isLargeInputEnabled: boolean;
    allowedOperators: OperatorCode[];
  }>;
}

const VALID_AGGS = new Set<VisualAggregation>(["NONE", "COUNT", "SUM", "AVG", "MIN", "MAX"]);

function assertAliasAndColumn(
  alias: string,
  columnName: string,
  aliasToSource: Map<string, string>,
  catalog: ApprovedDataSourceCatalog
): DataxDataType {
  const sourceId = aliasToSource.get(alias);
  if (!sourceId) {
    throw validationError(`Unknown table alias "${alias}".`);
  }
  if (!isValidIdentifier(columnName)) {
    throw validationError(`Invalid column identifier "${columnName}".`);
  }
  const ds = catalog.get(sourceId);
  const colType = ds?.columns.get(columnName.toUpperCase());
  if (!ds || !colType) {
    throw validationError(`Column "${columnName}" is not present in approved data source "${ds?.oracleName ?? sourceId}".`);
  }
  return colType;
}

export function extractVisualBaseFilterBinds(visualDefinitionJson: string | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (!visualDefinitionJson) return out;
  try {
    const parsed = JSON.parse(visualDefinitionJson) as { baseFilters?: Array<{ operator?: string; value?: unknown }> };
    if (!Array.isArray(parsed?.baseFilters)) return out;
    let idx = 0;
    for (const bf of parsed.baseFilters) {
      if (!bf || bf.operator === "IS_NULL" || bf.operator === "IS_NOT_NULL") continue;
      if (bf.value !== undefined && bf.value !== null && String(bf.value).trim() !== "") {
        out[`dz_bf_${idx++}`] = bf.value;
      }
    }
  } catch {
    return out;
  }
  return out;
}

export function buildVisualQuery(
  def: VisualDefinition,
  catalog: ApprovedDataSourceCatalog
): VisualCompiledResult {
  if (!catalog) {
    throw validationError("Approved data source catalog is required.");
  }
  const schemaCheck = VisualDefinitionSchema.safeParse(def);
  if (!schemaCheck.success) {
    throw validationError(schemaCheck.error.issues[0]?.message ?? "Invalid visual report definition.");
  }

  const validAliases = validateAliases(def);
  validateJoins(def, catalog);

  if (def.columns.length === 0) {
    throw validationError("Select at least one output column for the visual report.");
  }

  const aliasToSource = new Map<string, string>([[def.baseTable.alias, def.baseTable.sourceId]]);
  for (const j of def.joins) {
    aliasToSource.set(j.rightAlias, j.rightSourceId);
  }

  for (const sourceId of new Set(aliasToSource.values())) {
    const entry = catalog.get(sourceId);
    if (!entry) {
      throw validationError(`Data source "${sourceId}" is not active.`);
    }
    const check = isRegistrableObject(entry.oracleOwner, entry.oracleName);
    if (!check.ok) {
      throw validationError(check.reason);
    }
  }

  // Reserve dz_bf_* prefix exclusively for visual base filters so runtime user filters (dz_b*) never collide
  const binds = new BindCollector("dz_bf_");
  const selectParts: string[] = [];
  const groupByParts: string[] = [];
  let hasAggregate = false;

  const seenKeys = new Set<string>();
  const compiledColumns: VisualCompiledResult["columns"] = [];

  for (const col of def.columns) {
    if (!validAliases.has(col.tableAlias)) {
      throw validationError(`Unknown table alias "${col.tableAlias}" on column "${col.columnKey}".`);
    }
    const trustedType = assertAliasAndColumn(col.tableAlias, col.columnName, aliasToSource, catalog);
    if (!isValidIdentifier(col.columnKey)) {
      throw validationError(`Invalid columnKey "${col.columnKey}".`);
    }
    const upperKey = col.columnKey.toUpperCase();
    if (seenKeys.has(upperKey)) {
      throw validationError(`Duplicate output columnKey "${upperKey}".`);
    }
    seenKeys.add(upperKey);

    const agg: VisualAggregation = col.aggregation ?? "NONE";
    if (!VALID_AGGS.has(agg)) {
      throw validationError(`Unsupported aggregation "${agg}".`);
    }

    const colRef = `${quoteIdentifier(col.tableAlias)}.${quoteIdentifier(col.columnName)}`;
    const expr = agg === "NONE" ? colRef : `${agg}(${colRef})`;
    if (agg === "NONE") {
      groupByParts.push(colRef);
    } else {
      hasAggregate = true;
    }

    selectParts.push(`${expr} AS ${quoteIdentifier(upperKey)}`);
    compiledColumns.push({
      columnKey: upperKey,
      resultAlias: upperKey,
      sourceExpression: quoteIdentifier(upperKey),
      displayLabel: col.displayLabel.trim() || upperKey,
      dataxDataType: agg === "COUNT" ? "NUMBER" : trustedType,
      isSelectable: true,
      isDefaultOutput: col.isDefaultOutput ?? true,
      isSortable: col.isSortable ?? true,
    });
  }

  const baseEntry = catalog.get(def.baseTable.sourceId)!;
  const baseOwner = baseEntry.oracleOwner;
  const baseName = baseEntry.oracleName;

  const fromTables = [
    `${quoteIdentifier(baseOwner)}.${quoteIdentifier(baseName)} ${quoteIdentifier(def.baseTable.alias)}`,
  ];
  const joinClauses: string[] = [];
  const whereParts: string[] = [];

  for (const j of def.joins) {
    const rOwner = catalog ? catalog.get(j.rightSourceId)!.oracleOwner : j.rightOracleOwner;
    const rName = catalog ? catalog.get(j.rightSourceId)!.oracleName : j.rightOracleName;
    const onExpr = `${quoteIdentifier(j.leftAlias)}.${quoteIdentifier(j.leftColumn)} = ${quoteIdentifier(j.rightAlias)}.${quoteIdentifier(j.rightColumn)}`;
    if (j.joinType === "WHERE_EQUI") {
      fromTables.push(`${quoteIdentifier(rOwner)}.${quoteIdentifier(rName)} ${quoteIdentifier(j.rightAlias)}`);
      whereParts.push(onExpr);
    } else {
      joinClauses.push(
        `${j.joinType} JOIN ${quoteIdentifier(rOwner)}.${quoteIdentifier(rName)} ${quoteIdentifier(j.rightAlias)} ON ${onExpr}`
      );
    }
  }

  if (fromTables.length > 1 && joinClauses.length > 0) {
    // Convert WHERE_EQUI comma joins to ANSI INNER JOIN when mixed with ANSI joins to avoid ORA-00904
    const baseTbl = fromTables[0]!;
    const ansiRebuilt: string[] = [];
    let equiIdx = 0;
    for (const j of def.joins) {
      const rEntry = catalog.get(j.rightSourceId)!;
      const onExpr = `${quoteIdentifier(j.leftAlias)}.${quoteIdentifier(j.leftColumn)} = ${quoteIdentifier(j.rightAlias)}.${quoteIdentifier(j.rightColumn)}`;
      const kw = j.joinType === "LEFT" ? "LEFT JOIN" : "INNER JOIN";
      ansiRebuilt.push(`${kw} ${quoteIdentifier(rEntry.oracleOwner)}.${quoteIdentifier(rEntry.oracleName)} ${quoteIdentifier(j.rightAlias)} ON ${onExpr}`);
      if (j.joinType === "WHERE_EQUI") {
        whereParts.splice(equiIdx, 1);
      } else {
        equiIdx++;
      }
    }
    fromTables.length = 0;
    fromTables.push(baseTbl);
    joinClauses.length = 0;
    joinClauses.push(...ansiRebuilt);
  }
  const finalFromClause = `FROM ${fromTables.join(", ")}`;

  for (const bf of def.baseFilters) {
    const bfType = assertAliasAndColumn(bf.tableAlias, bf.columnName, aliasToSource, catalog);
    if (bfType === "CLOB" && bf.operator !== "IS_NULL" && bf.operator !== "IS_NOT_NULL") {
      throw validationError(`Base filter operator "${bf.operator}" is not supported on CLOB column "${bf.columnName}".`);
    }
    const ref = `${quoteIdentifier(bf.tableAlias)}.${quoteIdentifier(bf.columnName)}`;
    switch (bf.operator) {
      case "IS_NULL":
        whereParts.push(`${ref} IS NULL`);
        break;
      case "IS_NOT_NULL":
        whereParts.push(`${ref} IS NOT NULL`);
        break;
      default:
        if (bf.value === undefined || bf.value === null || String(bf.value).trim() === "") {
          throw validationError(`Base filter "${bf.operator}" on "${bf.columnName}" requires a non-empty value.`);
        }
        if (bf.operator === "EQ") whereParts.push(`${ref} = :${binds.add(bf.value)}`);
        else if (bf.operator === "NEQ") whereParts.push(`${ref} != :${binds.add(bf.value)}`);
        else if (bf.operator === "GT") whereParts.push(`${ref} > :${binds.add(bf.value)}`);
        else if (bf.operator === "GTE") whereParts.push(`${ref} >= :${binds.add(bf.value)}`);
        else if (bf.operator === "LT") whereParts.push(`${ref} < :${binds.add(bf.value)}`);
        else if (bf.operator === "LTE") whereParts.push(`${ref} <= :${binds.add(bf.value)}`);
        else throw validationError(`Unsupported base filter operator "${String(bf.operator)}".`);
    }
  }

  const seenParams = new Set<string>();
  for (const p of def.parameters ?? []) {
    const paramName = p.paramName.trim();
    if (!isValidIdentifier(paramName)) {
      throw validationError(`Invalid parameter name "${paramName}".`);
    }
    if (/^(dz_|dx_)/i.test(paramName)) {
      throw validationError(`Parameter name "${paramName}" uses a reserved prefix (dz_/dx_).`);
    }
    const upperParam = paramName.toUpperCase();
    if (seenParams.has(upperParam)) {
      throw validationError(`Duplicate parameter name "${paramName}".`);
    }
    seenParams.add(upperParam);

    if (!p.tableAlias || !p.columnName) continue;
    assertAliasAndColumn(p.tableAlias, p.columnName, aliasToSource, catalog);
    const ref = `${quoteIdentifier(p.tableAlias)}.${quoteIdentifier(p.columnName)}`;
    const matchType = p.matchType ?? (p.isMultiValue ? "IN" : "EQ");
    if (matchType === "IN") {
      whereParts.push(`${ref} IN (:${paramName})`);
    } else {
      const opSql = matchType === "GTE" ? ">=" : matchType === "LTE" ? "<=" : "=";
      if (p.isRequired) {
        whereParts.push(`${ref} ${opSql} :${paramName}`);
      } else {
        whereParts.push(`(:${paramName} IS NULL OR ${ref} ${opSql} :${paramName})`);
      }
    }
  }

  const orderByParts: string[] = [];
  for (const sort of def.defaultSorts) {
    const upperKey = sort.columnKey.toUpperCase();
    if (!seenKeys.has(upperKey)) {
      throw validationError(`Sort column "${sort.columnKey}" must be one of the selected output columns.`);
    }
    const dir = sort.direction === "DESC" ? "DESC" : "ASC";
    orderByParts.push(`${quoteIdentifier(upperKey)} ${dir}`);
  }

  const seenFilterKeys = new Set<string>();
  const compiledFilters: VisualCompiledResult["filterFields"] = def.filterFields.map((f) => {
    assertAliasAndColumn(f.tableAlias, f.columnName, aliasToSource, catalog);
    if (!isValidIdentifier(f.fieldKey)) {
      throw validationError(`Invalid filter fieldKey "${f.fieldKey}".`);
    }
    const upperFieldKey = f.fieldKey.toUpperCase();
    if (seenFilterKeys.has(upperFieldKey)) {
      throw validationError(`Duplicate filter fieldKey "${upperFieldKey}".`);
    }
    seenFilterKeys.add(upperFieldKey);
    const projectedCol = compiledColumns.find((c) => c.columnKey === upperFieldKey);
    if (!projectedCol) {
      throw validationError(`Filter field "${upperFieldKey}" must match a projected output column so WRAP mode can filter it.`);
    }
    const trustedType = projectedCol.dataxDataType;
    const normalizedOps: OperatorCode[] = [];
    for (const rawOp of f.allowedOperators) {
      const mapped = (rawOp === ("CONTAINS" as unknown) ? "LIKE" : rawOp) as OperatorCode;
      const opDef = OPERATOR_CATALOGUE[mapped];
      if (!opDef) {
        throw validationError(`Unsupported filter operator "${String(rawOp)}" on field "${upperFieldKey}".`);
      }
      if (!opDef.legalTypes.includes(trustedType)) {
        throw validationError(
          `Operator "${mapped}" is incompatible with ${trustedType} column "${upperFieldKey}".`
        );
      }
      if (!normalizedOps.includes(mapped)) {
        normalizedOps.push(mapped);
      }
    }
    return {
      fieldKey: upperFieldKey,
      displayLabel: f.displayLabel.trim() || upperFieldKey,
      expression: quoteIdentifier(upperFieldKey),
      dataxDataType: trustedType,
      isCaseInsensitive: Boolean(f.isCaseInsensitive),
      isLargeInputEnabled: Boolean(f.isLargeInputEnabled),
      allowedOperators: normalizedOps,
    };
  });

  const distinctKw = def.distinct && !hasAggregate ? "DISTINCT " : "";
  const lines = [
    `SELECT ${distinctKw}${selectParts.join(", ")}`,
    finalFromClause,
    ...joinClauses,
    ...(whereParts.length > 0 ? [`WHERE ${whereParts.join(" AND ")}`] : []),
    ...(hasAggregate && groupByParts.length > 0 ? [`GROUP BY ${groupByParts.join(", ")}`] : []),
    ...(orderByParts.length > 0 ? [`ORDER BY ${orderByParts.join(", ")}`] : []),
  ];

  return {
    sql: lines.join("\n"),
    bindParams: binds.binds,
    columns: compiledColumns,
    filterFields: compiledFilters,
  };
}
