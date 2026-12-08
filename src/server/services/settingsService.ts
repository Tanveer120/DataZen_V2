import type oracledb from "oracledb";
import { validationError } from "../domain/errors/AppError.js";
import { formatDateTime } from "../domain/dates/dateFormat.js";
import { uuidToRaw } from "../db/raw.js";

let maintenanceModeCached = false;

export function isMaintenanceMode(): boolean {
  return maintenanceModeCached;
}

export function setMaintenanceModeCache(enabled: boolean): void {
  maintenanceModeCached = enabled;
}

export async function loadMaintenanceModeState(conn: oracledb.Connection): Promise<boolean> {
  try {
    const res = await conn.execute<{ SETTING_VALUE: string | null }>(
      `SELECT SETTING_VALUE FROM DZ_APPLICATION_SETTINGS WHERE SETTING_KEY = 'MAINTENANCE_MODE'`
    );
    const val = res.rows?.[0]?.SETTING_VALUE?.trim().toLowerCase() === "true";
    maintenanceModeCached = val;
    return val;
  } catch {
    return maintenanceModeCached;
  }
}

export async function getAuditArtifactRetentionDays(conn: oracledb.Connection): Promise<number> {
  try {
    const res = await conn.execute<{ SETTING_VALUE: string | null }>(
      `SELECT SETTING_VALUE FROM DZ_APPLICATION_SETTINGS WHERE SETTING_KEY = 'AUDIT_ARTIFACT_RETENTION_DAYS'`
    );
    const raw = res.rows?.[0]?.SETTING_VALUE;
    const n = raw != null ? Number(raw.trim()) : 30;
    return Number.isFinite(n) && n >= 0 ? n : 30;
  } catch {
    return 30;
  }
}

export type SettingDatatype = "STRING" | "NUMBER" | "BOOLEAN" | "JSON";

export interface AppSettingItem {
  key: string;
  value: string;
  datatype: SettingDatatype;
  description: string;
  isEnvOnly: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

interface SettingSpec {
  key: string;
  defaultValue: () => string;
  datatype: SettingDatatype;
  description: string;
  isEnvOnly: boolean;
}

const SETTING_SPECS: SettingSpec[] = [
  {
    key: "MAX_ROWS_EXPORT",
    defaultValue: () => process.env.MAX_ROWS_EXPORT ?? "500000",
    datatype: "NUMBER",
    description: "Maximum rows streamed per XLSX export.",
    isEnvOnly: false,
  },
  {
    key: "MAX_CONCURRENT_EXPORTS",
    defaultValue: () => process.env.MAX_CONCURRENT_EXPORTS ?? "3",
    datatype: "NUMBER",
    description: "Maximum concurrent XLSX export streams.",
    isEnvOnly: false,
  },
  {
    key: "AUDIT_RETENTION_DAYS",
    defaultValue: () => "365",
    datatype: "NUMBER",
    description: "Days to retain DZ_AUDIT_EVENTS rows before retention cleanup.",
    isEnvOnly: false,
  },
  {
    key: "AUDIT_ARTIFACT_RETENTION_DAYS",
    defaultValue: () => "30",
    datatype: "NUMBER",
    description: "Days to retain execution Input/Output Excel audit files before auto-deletion (0 disables).",
    isEnvOnly: false,
  },
  {
    key: "EXECUTION_RETENTION_DAYS",
    defaultValue: () => "90",
    datatype: "NUMBER",
    description: "Days to retain DZ_REPORT_EXECUTIONS rows.",
    isEnvOnly: false,
  },
  {
    key: "LOGIN_ATTEMPT_RETENTION_DAYS",
    defaultValue: () => "30",
    datatype: "NUMBER",
    description: "Days to retain DZ_LOGIN_ATTEMPTS rows.",
    isEnvOnly: false,
  },
  {
    key: "MAINTENANCE_BANNER",
    defaultValue: () => "",
    datatype: "STRING",
    description: "Optional banner text shown to operators.",
    isEnvOnly: false,
  },
  {
    key: "MAINTENANCE_MODE",
    defaultValue: () => "false",
    datatype: "BOOLEAN",
    description: "When true, all non-admin users are logged out immediately and only administrators can sign in.",
    isEnvOnly: false,
  },
];

export async function listSettings(conn: oracledb.Connection): Promise<AppSettingItem[]> {
  const res = await conn.execute<{
    SETTING_KEY: string;
    SETTING_VALUE: string | null;
    DATATYPE: SettingDatatype;
    DESCRIPTION: string | null;
    IS_ENV_ONLY: string;
    UPDATED_AT: Date | null;
    UPDATED_BY: string | null;
  }>(`SELECT * FROM DZ_APPLICATION_SETTINGS ORDER BY SETTING_KEY`);

  const dbMap = new Map(
    (res.rows ?? []).map((r) => [r.SETTING_KEY, r])
  );

  return SETTING_SPECS.map((spec) => {
    const db = dbMap.get(spec.key);
    return {
      key: spec.key,
      value: db?.SETTING_VALUE ?? spec.defaultValue(),
      datatype: spec.datatype,
      description: db?.DESCRIPTION ?? spec.description,
      isEnvOnly: spec.isEnvOnly,
      updatedAt: db?.UPDATED_AT ? formatDateTime(db.UPDATED_AT) : null,
      updatedBy: db?.UPDATED_BY ?? null,
    };
  });
}

export async function updateSetting(
  conn: oracledb.Connection,
  key: string,
  value: string,
  actorUsername: string
): Promise<void> {
  const spec = SETTING_SPECS.find((s) => s.key === key);
  if (!spec) {
    throw validationError(`Unknown setting key "${key}".`);
  }
  if (spec.isEnvOnly) {
    throw validationError(`Setting "${key}" is environment-only and cannot be overridden in the database.`);
  }

  const trimmed = value.trim();
  if (spec.datatype === "NUMBER" && (!trimmed || Number.isNaN(Number(trimmed)))) {
    throw validationError(`Setting "${key}" must be a valid number.`);
  }
  if (spec.datatype === "BOOLEAN" && trimmed !== "true" && trimmed !== "false") {
    throw validationError(`Setting "${key}" must be "true" or "false".`);
  }

  await conn.execute(
    `MERGE INTO DZ_APPLICATION_SETTINGS dst
     USING (
       SELECT :1 AS SETTING_KEY,
              :2 AS SETTING_VALUE,
              :3 AS DATATYPE,
              :4 AS DESCRIPTION,
              :5 AS UPDATED_BY
       FROM DUAL
     ) src
     ON (dst.SETTING_KEY = src.SETTING_KEY)
     WHEN MATCHED THEN
       UPDATE SET SETTING_VALUE = src.SETTING_VALUE,
                  DATATYPE = src.DATATYPE,
                  DESCRIPTION = src.DESCRIPTION,
                  UPDATED_AT = SYSTIMESTAMP,
                  UPDATED_BY = src.UPDATED_BY
     WHEN NOT MATCHED THEN
       INSERT (SETTING_KEY, SETTING_VALUE, DATATYPE, DESCRIPTION, IS_ENV_ONLY, UPDATED_AT, UPDATED_BY)
       VALUES (src.SETTING_KEY, src.SETTING_VALUE, src.DATATYPE, src.DESCRIPTION, 'N', SYSTIMESTAMP, src.UPDATED_BY)`,
    [key, trimmed, spec.datatype, spec.description, actorUsername]
  );

  if (key === "MAINTENANCE_MODE") {
    maintenanceModeCached = trimmed === "true";
  }
  await conn.commit();
}

/**
 * Enable or disable maintenance mode. When enabled, immediately revokes all active
 * non-admin sessions (keeping the acting admin's session active) and updates the cache.
 */
export async function setMaintenanceMode(
  conn: oracledb.Connection,
  enabled: boolean,
  actorUserId: string,
  actorUsername: string
): Promise<{ revokedCount: number }> {
  await updateSetting(conn, "MAINTENANCE_MODE", enabled ? "true" : "false", actorUsername);
  let revokedCount = 0;
  if (enabled) {
    const res = await conn.execute(
      `UPDATE DZ_USER_SESSIONS
       SET REVOKED_AT = SYSTIMESTAMP,
           REVOKED_REASON = 'MAINTENANCE_MODE'
       WHERE REVOKED_AT IS NULL
         AND USER_ID != :1`,
      [uuidToRaw(actorUserId)]
    );
    revokedCount = res.rowsAffected ?? 0;
  }
  await conn.commit();
  return { revokedCount };
}
