import { isValidIdentifier } from "../compiler/binds.js";

const BLOCKED_EXACT_SCHEMAS = new Set([
  "SYS",
  "SYSTEM",
  "XDB",
  "CTXSYS",
  "MDSYS",
  "ORDSYS",
  "ORDPLUGINS",
  "ORDDATA",
  "LBACSYS",
  "DBSNMP",
  "OUTLN",
  "WMSYS",
  "APPQOSSYS",
  "OLAPSYS",
  "GSMADMIN_INTERNAL",
  "AUDSYS",
  "DVSYS",
  "OJVMSYS",
  "SI_INFORMTN_SCHEMA",
  "DIP",
  "XS$NULL",
  "PUBLIC",
  "ANONYMOUS",
  "SYSMAN",
  "EXFSYS",
]);

const BLOCKED_SCHEMA_PREFIXES = ["APEX_", "FLOWS_"];

const BLOCKED_OBJECT_PREFIXES = [
  "DZ_",
  "DBA_",
  "ALL_",
  "USER_",
  "V$",
  "GV$",
  "V_$",
  "GV_$",
  "CDB_",
  "X$",
  "WRI$_",
  "KU$_",
  "SYS_",
  "BIN$",
];

export function isBlockedSchema(schemaName: string): boolean {
  const upper = schemaName.trim().toUpperCase();
  return BLOCKED_EXACT_SCHEMAS.has(upper) || BLOCKED_SCHEMA_PREFIXES.some((p) => upper.startsWith(p));
}

export function isBlockedObjectName(objectName: string): boolean {
  const upper = objectName.trim().toUpperCase();
  return BLOCKED_OBJECT_PREFIXES.some((p) => upper.startsWith(p));
}

export type RegistrableCheckResult =
  | { ok: true; owner: string; name: string }
  | { ok: false; reason: string };

/**
 * Enforce strict allowlist rules before registering, re-introspecting, or querying
 * an Oracle table/view as a DataZen data source.
 */
export function isRegistrableObject(
  oracleOwner: string,
  oracleName: string,
  appSchema?: string
): RegistrableCheckResult {
  const owner = oracleOwner.trim().toUpperCase();
  const name = oracleName.trim().toUpperCase();

  if (!isValidIdentifier(owner) || !isValidIdentifier(name)) {
    return { ok: false, reason: "Invalid Oracle owner or object identifier." };
  }

  if (BLOCKED_EXACT_SCHEMAS.has(owner) || BLOCKED_SCHEMA_PREFIXES.some((p) => owner.startsWith(p))) {
    return { ok: false, reason: `System or restricted schema "${owner}" cannot be used as a data source.` };
  }

  if (appSchema && owner === appSchema.trim().toUpperCase()) {
    return {
      ok: false,
      reason: `Application metadata schema "${owner}" cannot be registered as a business data source.`,
    };
  }

  if (BLOCKED_OBJECT_PREFIXES.some((p) => name.startsWith(p))) {
    return {
      ok: false,
      reason: `Internal or dictionary object "${name}" cannot be registered as a data source.`,
    };
  }

  return { ok: true, owner, name };
}
