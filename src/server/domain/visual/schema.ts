import { z } from "zod";
import type { DataxDataType } from "../../repositories/dataSourceRepo.js";
import { OPERATOR_CATALOGUE, type OperatorCode } from "../operators/catalogue.js";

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

const DataTypeSchema = z.enum(["TEXT", "NUMBER", "DATE", "CLOB"]);
const ValidOpCodes = new Set(Object.keys(OPERATOR_CATALOGUE));

export const VisualDefinitionSchema = z.object({
  baseTable: z.object({
    sourceId: z.string().trim().min(1).max(64),
    oracleOwner: z.string().trim().min(1).max(128),
    oracleName: z.string().trim().min(1).max(128),
    alias: z.string().trim().min(1).max(32),
  }),
  joins: z
    .array(
      z.object({
        joinType: z.enum(["INNER", "LEFT", "WHERE_EQUI"]),
        leftAlias: z.string().trim().min(1).max(32),
        leftColumn: z.string().trim().min(1).max(128),
        rightSourceId: z.string().trim().min(1).max(64),
        rightOracleOwner: z.string().trim().min(1).max(128),
        rightOracleName: z.string().trim().min(1).max(128),
        rightAlias: z.string().trim().min(1).max(32),
        rightColumn: z.string().trim().min(1).max(128),
      })
    )
    .max(3, "Visual reports support at most 3 joins."),
  columns: z
    .array(
      z.object({
        tableAlias: z.string().trim().min(1).max(32),
        columnName: z.string().trim().min(1).max(128),
        columnKey: z.string().trim().min(1).max(128),
        displayLabel: z.string().max(128),
        dataxDataType: DataTypeSchema,
        aggregation: z.enum(["NONE", "COUNT", "SUM", "AVG", "MIN", "MAX"]).optional(),
        isDefaultOutput: z.boolean().optional(),
        isSortable: z.boolean().optional(),
      })
    )
    .min(1)
    .max(100),
  filterFields: z
    .array(
      z.object({
        fieldKey: z.string().trim().min(1).max(128),
        tableAlias: z.string().trim().min(1).max(32),
        columnName: z.string().trim().min(1).max(128),
        displayLabel: z.string().max(128),
        dataxDataType: DataTypeSchema,
        isCaseInsensitive: z.boolean().optional(),
        isLargeInputEnabled: z.boolean().optional(),
        allowedOperators: z
          .array(
            z.string().refine((op) => op === "CONTAINS" || ValidOpCodes.has(op), "Unsupported filter operator")
          )
          .max(20),
      })
    )
    .max(100),
  baseFilters: z
    .array(
      z.object({
        tableAlias: z.string().trim().min(1).max(32),
        columnName: z.string().trim().min(1).max(128),
        operator: z.enum(["EQ", "NEQ", "GT", "GTE", "LT", "LTE", "IS_NULL", "IS_NOT_NULL"]),
        value: z.union([z.string().max(4000), z.number().finite(), z.null()]).optional(),
      })
    )
    .max(50),
  parameters: z
    .array(
      z.object({
        paramName: z.string().trim().min(1).max(64),
        displayLabel: z.string().max(128),
        dataxDataType: DataTypeSchema,
        isRequired: z.boolean(),
        isMultiValue: z.boolean().optional(),
        defaultValue: z.string().max(4000).nullable(),
        tableAlias: z.string().trim().max(32).optional(),
        columnName: z.string().trim().max(128).optional(),
        matchType: z.enum(["EQ", "IN", "GTE", "LTE"]).optional(),
      })
    )
    .max(50)
    .default([]),
  defaultSorts: z
    .array(
      z.object({
        columnKey: z.string().trim().min(1).max(128),
        direction: z.enum(["ASC", "DESC"]),
      })
    )
    .max(20),
  distinct: z.boolean().optional(),
});
