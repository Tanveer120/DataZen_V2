import { BindCollector, isValidIdentifier, quoteIdentifier } from "../compiler/binds.js";
import { validationError } from "../errors/AppError.js";
import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import type { OperatorCode } from "../operators/catalogue.js";
import { validateAliases } from "./aliases.js";
import { validateJoins } from "./joins.js";
import type { ApprovedDataSourceCatalog, VisualAggregation, VisualDefinition } from "./schema.js";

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
  catalog?: ApprovedDataSourceCatalog
): void {
  const sourceId = aliasToSource.get(alias);
  if (!sourceId) {
    throw validationError(`Unknown table alias "${alias}".`);
  }
  if (!isValidIdentifier(columnName)) {
    throw validationError(`Invalid column identifier "${columnName}".`);
  }
  if (catalog) {
    const ds = catalog.get(sourceId);
    if (!ds || !ds.columns.has(columnName.toUpperCase())) {
      throw validationError(`Column "${columnName}" is not present in approved data source "${ds?.oracleName ?? sourceId}".`);
    }
  }
}

export function buildVisualQuery(
  def: VisualDefinition,
  catalog?: ApprovedDataSourceCatalog
): VisualCompiledResult {
  const validAliases = validateAliases(def);
  validateJoins(def, catalog);

  if (def.columns.length === 0) {
    throw validationError("Select at least one output column for the visual report.");
  }

  const aliasToSource = new Map<string, string>([[def.baseTable.alias, def.baseTable.sourceId]]);
  for (const j of def.joins) {
    aliasToSource.set(j.rightAlias, j.rightSourceId);
  }

  const binds = new BindCollector();
  const selectParts: string[] = [];
  const groupByParts: string[] = [];
  let hasAggregate = false;

  const seenKeys = new Set<string>();
  const compiledColumns: VisualCompiledResult["columns"] = [];

  for (const col of def.columns) {
    if (!validAliases.has(col.tableAlias)) {
      throw validationError(`Unknown table alias "${col.tableAlias}" on column "${col.columnKey}".`);
    }
    assertAliasAndColumn(col.tableAlias, col.columnName, aliasToSource, catalog);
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
      dataxDataType: agg === "COUNT" ? "NUMBER" : col.dataxDataType,
      isSelectable: true,
      isDefaultOutput: col.isDefaultOutput ?? true,
      isSortable: col.isSortable ?? true,
    });
  }

  const baseOwner = catalog ? catalog.get(def.baseTable.sourceId)!.oracleOwner : def.baseTable.oracleOwner;
  const baseName = catalog ? catalog.get(def.baseTable.sourceId)!.oracleName : def.baseTable.oracleName;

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

  const fromClause = `FROM ${fromTables.join(", ")}`;

  for (const bf of def.baseFilters) {
    assertAliasAndColumn(bf.tableAlias, bf.columnName, aliasToSource, catalog);
    const ref = `${quoteIdentifier(bf.tableAlias)}.${quoteIdentifier(bf.columnName)}`;
    switch (bf.operator) {
      case "IS_NULL":
        whereParts.push(`${ref} IS NULL`);
        break;
      case "IS_NOT_NULL":
        whereParts.push(`${ref} IS NOT NULL`);
        break;
      case "EQ":
        whereParts.push(`${ref} = :${binds.add(bf.value ?? null)}`);
        break;
      case "NEQ":
        whereParts.push(`${ref} != :${binds.add(bf.value ?? null)}`);
        break;
      case "GT":
        whereParts.push(`${ref} > :${binds.add(bf.value ?? null)}`);
        break;
      case "GTE":
        whereParts.push(`${ref} >= :${binds.add(bf.value ?? null)}`);
        break;
      case "LT":
        whereParts.push(`${ref} < :${binds.add(bf.value ?? null)}`);
        break;
      case "LTE":
        whereParts.push(`${ref} <= :${binds.add(bf.value ?? null)}`);
        break;
      default:
        throw validationError(`Unsupported base filter operator "${String(bf.operator)}".`);
    }
  }

  for (const p of def.parameters ?? []) {
    if (!p.tableAlias || !p.columnName) continue;
    assertAliasAndColumn(p.tableAlias, p.columnName, aliasToSource, catalog);
    const paramName = p.paramName.trim();
    if (!isValidIdentifier(paramName)) {
      throw validationError(`Invalid parameter name "${paramName}".`);
    }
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

  const compiledFilters: VisualCompiledResult["filterFields"] = def.filterFields.map((f) => {
    assertAliasAndColumn(f.tableAlias, f.columnName, aliasToSource, catalog);
    if (!isValidIdentifier(f.fieldKey)) {
      throw validationError(`Invalid filter fieldKey "${f.fieldKey}".`);
    }
    const upperFieldKey = f.fieldKey.toUpperCase();
    if (!seenKeys.has(upperFieldKey)) {
      throw validationError(`Filter field "${upperFieldKey}" must match a projected output column so WRAP mode can filter it.`);
    }
    return {
      fieldKey: upperFieldKey,
      displayLabel: f.displayLabel.trim() || upperFieldKey,
      expression: quoteIdentifier(upperFieldKey),
      dataxDataType: f.dataxDataType,
      isCaseInsensitive: Boolean(f.isCaseInsensitive),
      isLargeInputEnabled: Boolean(f.isLargeInputEnabled),
      allowedOperators: f.allowedOperators,
    };
  });

  const distinctKw = def.distinct && !hasAggregate ? "DISTINCT " : "";
  const lines = [
    `SELECT ${distinctKw}${selectParts.join(", ")}`,
    fromClause,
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
