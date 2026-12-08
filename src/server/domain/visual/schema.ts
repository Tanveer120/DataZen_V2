import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import type { OperatorCode } from "../operators/catalogue.js";

export type VisualJoinType = "INNER" | "LEFT" | "WHERE_EQUI";
export type VisualAggregation = "NONE" | "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";

export interface VisualTableRef {
  sourceId: string;
  oracleOwner: string;
  oracleName: string;
  alias: string;
}

export interface VisualJoin {
  joinType: VisualJoinType;
  leftAlias: string;
  leftColumn: string;
  rightSourceId: string;
  rightOracleOwner: string;
  rightOracleName: string;
  rightAlias: string;
  rightColumn: string;
}

export interface VisualColumn {
  tableAlias: string;
  columnName: string;
  columnKey: string;
  displayLabel: string;
  dataxDataType: DataxDataType;
  aggregation?: VisualAggregation;
  isDefaultOutput?: boolean;
  isSortable?: boolean;
}

export interface VisualFilterField {
  fieldKey: string;
  tableAlias: string;
  columnName: string;
  displayLabel: string;
  dataxDataType: DataxDataType;
  isCaseInsensitive?: boolean;
  isLargeInputEnabled?: boolean;
  allowedOperators: OperatorCode[];
}

export interface VisualBaseFilter {
  tableAlias: string;
  columnName: string;
  operator: "EQ" | "NEQ" | "GT" | "GTE" | "LT" | "LTE" | "IS_NULL" | "IS_NOT_NULL";
  value?: string | number | null;
}

export type VisualParameterMatchType = "EQ" | "IN" | "GTE" | "LTE";

export interface VisualParameter {
  paramName: string;
  displayLabel: string;
  dataxDataType: DataxDataType;
  isRequired: boolean;
  isMultiValue?: boolean;
  defaultValue: string | null;
  tableAlias?: string;
  columnName?: string;
  matchType?: VisualParameterMatchType;
}

export interface VisualSort {
  columnKey: string;
  direction: "ASC" | "DESC";
}

export interface VisualDefinition {
  baseTable: VisualTableRef;
  joins: VisualJoin[];
  columns: VisualColumn[];
  filterFields: VisualFilterField[];
  baseFilters: VisualBaseFilter[];
  parameters: VisualParameter[];
  defaultSorts: VisualSort[];
  distinct?: boolean;
}

export interface ApprovedDataSourceEntry {
  sourceId: string;
  oracleOwner: string;
  oracleName: string;
  columns: Map<string, DataxDataType>;
}

export type ApprovedDataSourceCatalog = Map<string, ApprovedDataSourceEntry>;
