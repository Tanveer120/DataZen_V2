import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import type { DirectoryUser } from "../auth/ad/authenticate.js";
import { authzError } from "../domain/errors/AppError.js";
import type { RoleMappingInput, UserOverrideInput } from "../auth/permissions.js";
import { getEnv } from "../config/env.js";

export interface DbUser {
  userId: string;
  userIdRaw: Buffer;
  samAccountName: string;
  displayName: string;
  email: string | null;
  appEnabled: boolean;
  permissionEpoch: number;
}

export interface DbSession {
  sessionId: string;
  sessionIdRaw: Buffer;
  userId: string;
  userIdRaw: Buffer;
  rotatedFrom: Buffer | null;
  revokedAt: Date | null;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  permissionEpoch: number;
  groupSids: string[];
  permissions: string[];
  appEnabled: boolean;
  directoryDisabled: boolean;
  samAccountName: string;
  displayName: string;
}

export interface SessionAuthState {
  appEnabled: boolean;
  directoryDisabled: boolean;
  revoked: boolean;
  expiresAtMs: number;
  permissionEpoch: number;
  permissions: string[];
}

function safeTruncate(val: string | undefined | null, maxLen: number): string | null {
  if (!val) return null;
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function countRecentFailedAttempts(
  conn: oracledb.Connection,
  samAccountName: string,
  windowMinutes: number,
  ipAddress?: string
): Promise<number> {
  // Exclude THROTTLED_PRE_BIND and post-auth policy denials so pre-bind lockout cannot self-renew.
  // When ipAddress is provided, key by (samAccountName, ipAddress) so remote attackers cannot lock a victim's office IP.
  const sam = samAccountName.slice(0, 128);
  if (ipAddress) {
    const res = await conn.execute<{ CNT: number }>(
      `SELECT COUNT(*) AS CNT
       FROM DZ_LOGIN_ATTEMPTS
       WHERE UPPER(SAM_ACCOUNT_NAME) = UPPER(:1)
         AND IP_ADDRESS = :2
         AND OUTCOME NOT IN ('SUCCESS', 'THROTTLED_PRE_BIND', 'APP_DISABLED', 'NOT_ENTITLED', 'MAINTENANCE_MODE', 'LDAP_UNAVAILABLE')
         AND OCCURRED_AT > SYSTIMESTAMP - NUMTODSINTERVAL(:3, 'MINUTE')`,
      [sam, safeTruncate(ipAddress, 64) ?? "unknown", windowMinutes]
    );
    return res.rows?.[0]?.CNT ?? 0;
  }

  const res = await conn.execute<{ CNT: number }>(
    `SELECT COUNT(*) AS CNT
     FROM DZ_LOGIN_ATTEMPTS
     WHERE UPPER(SAM_ACCOUNT_NAME) = UPPER(:1)
       AND OUTCOME NOT IN ('SUCCESS', 'THROTTLED_PRE_BIND', 'APP_DISABLED', 'NOT_ENTITLED', 'MAINTENANCE_MODE', 'LDAP_UNAVAILABLE')
       AND OCCURRED_AT > SYSTIMESTAMP - NUMTODSINTERVAL(:2, 'MINUTE')`,
    [sam, windowMinutes]
  );
  return res.rows?.[0]?.CNT ?? 0;
}

export async function recordLoginAttempt(
  conn: oracledb.Connection,
  input: { samAccountName: string; ipAddress: string; outcome: string; subCode: string | null; requestId?: string }
): Promise<void> {
  const { raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_LOGIN_ATTEMPTS (ATTEMPT_ID, SAM_ACCOUNT_NAME, IP_ADDRESS, OUTCOME, AD_SUB_CODE, REQUEST_ID)
     VALUES (:1, :2, :3, :4, :5, :6)`,
    [
      raw,
      safeTruncate(input.samAccountName, 128) ?? "unknown",
      safeTruncate(input.ipAddress, 64) ?? "unknown",
      safeTruncate(input.outcome, 32) ?? "UNKNOWN",
      safeTruncate(input.subCode, 16),
      safeTruncate(input.requestId, 64),
    ]
  );
}

export async function findMappingsBySids(
  conn: oracledb.Connection,
  sids: string[]
): Promise<RoleMappingInput[]> {
  if (sids.length === 0) return [];

  // In explicit opt-in dev local mode, resolve DEV_ROLE:* without persisting DB grants
  const devRoleCodes = sids
    .filter((s) => s.startsWith("DEV_ROLE:"))
    .map((s) => s.slice("DEV_ROLE:".length).toUpperCase());
  const adSids = sids.filter((s) => !s.startsWith("DEV_ROLE:"));

  const grouped = new Map<string, string[]>();
  const env = getEnv();
  const ORACLE_IN_CHUNK = 900;

  if (devRoleCodes.length > 0 && env.NODE_ENV !== "production" && env.DEV_LOCAL_AUTH && !env.LDAP_ENABLED) {
    for (let offset = 0; offset < devRoleCodes.length; offset += ORACLE_IN_CHUNK) {
      const chunk = devRoleCodes.slice(offset, offset + ORACLE_IN_CHUNK);
      const devPlaceholders = chunk.map((_, i) => `:${i + 1}`).join(",");
      const devRes = await conn.execute<{ ROLE_CODE: string; PERMISSION_CODE: string | null }>(
        `SELECT DISTINCT r.ROLE_CODE, p.PERMISSION_CODE
         FROM DZ_ROLES r
         LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
         LEFT JOIN DZ_PERMISSIONS p ON p.PERMISSION_ID = rp.PERMISSION_ID
         WHERE r.IS_ACTIVE = 'Y'
           AND UPPER(r.ROLE_CODE) IN (${devPlaceholders})`,
        chunk
      );
      for (const row of devRes.rows ?? []) {
        const list = grouped.get(row.ROLE_CODE) ?? [];
        if (row.PERMISSION_CODE && !list.includes(row.PERMISSION_CODE)) list.push(row.PERMISSION_CODE);
        grouped.set(row.ROLE_CODE, list);
      }
    }
  }

  if (adSids.length > 0) {
    for (let offset = 0; offset < adSids.length; offset += ORACLE_IN_CHUNK) {
      const chunk = adSids.slice(offset, offset + ORACLE_IN_CHUNK);
      const placeholders = chunk.map((_, i) => `:${i + 1}`).join(",");
      const res = await conn.execute<{ ROLE_CODE: string; PERMISSION_CODE: string | null }>(
        `SELECT DISTINCT r.ROLE_CODE, p.PERMISSION_CODE
         FROM DZ_AD_GROUP_ROLE_MAPPINGS m
         JOIN DZ_ROLES r ON r.ROLE_ID = m.ROLE_ID AND r.IS_ACTIVE = 'Y'
         LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
         LEFT JOIN DZ_PERMISSIONS p ON p.PERMISSION_ID = rp.PERMISSION_ID
         WHERE m.IS_ACTIVE = 'Y'
           AND m.AD_GROUP_SID IN (${placeholders})`,
        chunk
      );
      for (const row of res.rows ?? []) {
        const list = grouped.get(row.ROLE_CODE) ?? [];
        if (row.PERMISSION_CODE && !list.includes(row.PERMISSION_CODE)) list.push(row.PERMISSION_CODE);
        grouped.set(row.ROLE_CODE, list);
      }
    }
  }

  return [...grouped.entries()].map(([roleCode, permissions]) => ({ roleCode, permissions }));
}

export async function findUserOverrides(
  conn: oracledb.Connection,
  userIdRaw: Buffer
): Promise<UserOverrideInput[]> {
  const res = await conn.execute<{ ROLE_CODE: string; EFFECT: "GRANT" | "DENY"; PERMISSION_CODE: string | null }>(
    `SELECT r.ROLE_CODE, uo.EFFECT, p.PERMISSION_CODE
     FROM DZ_USER_ROLE_OVERRIDES uo
     JOIN DZ_ROLES r ON r.ROLE_ID = uo.ROLE_ID AND r.IS_ACTIVE = 'Y'
     LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
     LEFT JOIN DZ_PERMISSIONS p ON p.PERMISSION_ID = rp.PERMISSION_ID
     WHERE uo.USER_ID = :1`,
    [userIdRaw]
  );

  const grouped = new Map<string, { effect: "GRANT" | "DENY"; permissions: string[] }>();
  for (const row of res.rows ?? []) {
    const existing = grouped.get(row.ROLE_CODE) ?? { effect: row.EFFECT, permissions: [] };
    if (row.PERMISSION_CODE) existing.permissions.push(row.PERMISSION_CODE);
    grouped.set(row.ROLE_CODE, existing);
  }
  return [...grouped.entries()].map(([roleCode, v]) => ({ roleCode, effect: v.effect, permissions: v.permissions }));
}

export async function upsertUserFromDirectory(
  conn: oracledb.Connection,
  dirUser: DirectoryUser
): Promise<DbUser> {
  const existing = await conn.execute<{
    USER_ID: Buffer;
    APP_ENABLED: string;
    AD_OBJECT_GUID?: string;
    AD_OBJECT_SID?: string;
    EMAIL?: string | null;
    PERMISSION_EPOCH?: number;
  }>(
    `SELECT USER_ID, APP_ENABLED, AD_OBJECT_GUID, AD_OBJECT_SID, EMAIL, PERMISSION_EPOCH
     FROM DZ_USERS
     WHERE AD_OBJECT_GUID = :1 OR LOWER(SAM_ACCOUNT_NAME) = LOWER(:2)
     ORDER BY CASE WHEN AD_OBJECT_GUID = :3 THEN 0 ELSE 1 END
     FETCH FIRST 1 ROWS ONLY`,
    [dirUser.objectGuid, dirUser.samAccountName, dirUser.objectGuid]
  );

  if (existing.rows && existing.rows.length > 0) {
    const row = existing.rows[0]!;
    const isV1Pending = (row.AD_OBJECT_SID ?? "").startsWith("V1-PENDING-");
    if (
      row.AD_OBJECT_GUID &&
      dirUser.objectGuid &&
      row.AD_OBJECT_GUID !== dirUser.objectGuid &&
      !isV1Pending
    ) {
      throw authzError(
        "Directory identity mismatch for this username. Contact an administrator.",
        "AUTH_IDENTITY_CONFLICT"
      );
    }
    if (isV1Pending) {
      const migratedEmail = row.EMAIL?.trim().toLowerCase();
      if (!migratedEmail) {
        throw authzError(
          "Pre-migrated account has no email/UPN on file; administrator verification is required before first sign-in.",
          "AUTH_IDENTITY_CONFLICT"
        );
      }
      const dirEmails = [dirUser.email, dirUser.userPrincipalName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim().toLowerCase());
      if (!dirEmails.includes(migratedEmail)) {
        throw authzError(
          "Directory email/UPN does not match pre-migrated account. Contact an administrator.",
          "AUTH_IDENTITY_CONFLICT"
        );
      }
    }

    await conn.execute(
      `UPDATE DZ_USERS
       SET AD_OBJECT_GUID = :1,
           AD_OBJECT_SID = :2,
           AD_DISTINGUISHED_NAME = :3,
           SAM_ACCOUNT_NAME = :4,
           USER_PRINCIPAL_NAME = :5,
           DISPLAY_NAME = :6,
           EMAIL = :7,
           DEPARTMENT = :8,
           TITLE = :9,
           DIRECTORY_DISABLED = 'N',
           LAST_DIRECTORY_SYNC_AT = SYSTIMESTAMP,
           LAST_LOGIN_AT = SYSTIMESTAMP,
           UPDATED_AT = SYSTIMESTAMP
       WHERE USER_ID = :10`,
      [
        dirUser.objectGuid,
        dirUser.objectSid,
        dirUser.dn,
        dirUser.samAccountName,
        dirUser.userPrincipalName,
        dirUser.displayName,
        dirUser.email,
        dirUser.department,
        dirUser.title,
        row.USER_ID,
      ]
    );
    return {
      userId: rawToUuid(row.USER_ID),
      userIdRaw: row.USER_ID,
      samAccountName: dirUser.samAccountName,
      displayName: dirUser.displayName,
      email: dirUser.email,
      appEnabled: row.APP_ENABLED === "Y",
      permissionEpoch: row.PERMISSION_EPOCH ?? 1,
    };
  }

  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_USERS (
       USER_ID, AD_OBJECT_GUID, AD_OBJECT_SID, AD_DISTINGUISHED_NAME,
       SAM_ACCOUNT_NAME, USER_PRINCIPAL_NAME, DISPLAY_NAME, EMAIL, DEPARTMENT, TITLE,
       AUTH_SOURCE, APP_ENABLED, DIRECTORY_DISABLED, PERMISSION_EPOCH, LAST_DIRECTORY_SYNC_AT, LAST_LOGIN_AT
     ) VALUES (
       :1, :2, :3, :4, :5, :6, :7, :8, :9, :10, 'AD', 'Y', 'N', 1, SYSTIMESTAMP, SYSTIMESTAMP
     )`,
    [
      raw,
      dirUser.objectGuid,
      dirUser.objectSid,
      dirUser.dn,
      dirUser.samAccountName,
      dirUser.userPrincipalName,
      dirUser.displayName,
      dirUser.email,
      dirUser.department,
      dirUser.title,
    ]
  );

  return {
    userId: uuid,
    userIdRaw: raw,
    samAccountName: dirUser.samAccountName,
    displayName: dirUser.displayName,
    email: dirUser.email,
    appEnabled: true,
    permissionEpoch: 1,
  };
}

export async function insertSession(
  conn: oracledb.Connection,
  input: {
    sessionId?: string;
    sessionIdRaw?: Buffer;
    userIdRaw: Buffer;
    refreshHash: string;
    groupSids: string[];
    permissions: string[];
    permissionEpoch?: number;
    ipAddress: string;
    userAgent?: string;
    refreshTtlSec: number;
    absoluteExpiresAt?: Date;
  }
): Promise<{ sessionId: string; sessionIdRaw: Buffer }> {
  const generated = input.sessionId && input.sessionIdRaw ? { uuid: input.sessionId, raw: input.sessionIdRaw } : newUuidRaw();
  const expiresAt = new Date(Date.now() + input.refreshTtlSec * 1000);
  const absExpires = input.absoluteExpiresAt ?? new Date(Date.now() + 12 * 3600 * 1000);

  await conn.execute(
    `INSERT INTO DZ_USER_SESSIONS (
       SESSION_ID, USER_ID, REFRESH_HASH, AD_GROUPS_JSON, PERMISSIONS_JSON,
       PERMISSION_EPOCH, IP_ADDRESS, USER_AGENT, EXPIRES_AT, ABSOLUTE_EXPIRES_AT
     ) VALUES (:1, :2, :3, :4, :5, :6, :7, :8, :9, :10)`,
    [
      generated.raw,
      input.userIdRaw,
      input.refreshHash,
      JSON.stringify(input.groupSids),
      JSON.stringify(input.permissions),
      input.permissionEpoch ?? 1,
      safeTruncate(input.ipAddress, 64) ?? "unknown",
      safeTruncate(input.userAgent, 500),
      expiresAt,
      absExpires,
    ]
  );

  return { sessionId: generated.uuid, sessionIdRaw: generated.raw };
}

export async function findSessionAuthState(
  conn: oracledb.Connection,
  sessionId: string
): Promise<SessionAuthState | null> {
  const res = await conn.execute<{
    REVOKED_AT: Date | null;
    EXPIRES_AT: Date;
    ABSOLUTE_EXPIRES_AT: Date;
    PERMISSIONS_JSON: string | null;
    APP_ENABLED: string;
    DIRECTORY_DISABLED: string | null;
    USER_PERMISSION_EPOCH: number;
    SESSION_PERMISSION_EPOCH: number;
  }>(
    `SELECT s.REVOKED_AT, s.EXPIRES_AT, s.ABSOLUTE_EXPIRES_AT, s.PERMISSIONS_JSON,
            s.PERMISSION_EPOCH AS SESSION_PERMISSION_EPOCH,
            u.APP_ENABLED, u.DIRECTORY_DISABLED, u.PERMISSION_EPOCH AS USER_PERMISSION_EPOCH
     FROM DZ_USER_SESSIONS s
     JOIN DZ_USERS u ON u.USER_ID = s.USER_ID
     WHERE s.SESSION_ID = :1`,
    [uuidToRaw(sessionId)]
  );

  const row = res.rows?.[0];
  if (!row) return null;

  const expiresAtMs = Math.min(row.EXPIRES_AT.getTime(), row.ABSOLUTE_EXPIRES_AT.getTime());
  return {
    revoked: row.REVOKED_AT !== null,
    expiresAtMs,
    appEnabled: row.APP_ENABLED === "Y",
    directoryDisabled: row.DIRECTORY_DISABLED === "Y",
    permissionEpoch: row.USER_PERMISSION_EPOCH ?? row.SESSION_PERMISSION_EPOCH ?? 1,
    permissions: parseJsonStringArray(row.PERMISSIONS_JSON),
  };
}

export async function findSessionByRefreshHash(
  conn: oracledb.Connection,
  refreshHash: string,
  forUpdate = false
): Promise<DbSession | null> {
  const lockClause = forUpdate ? " FOR UPDATE OF s.SESSION_ID" : "";
  const res = await conn.execute<{
    SESSION_ID: Buffer;
    USER_ID: Buffer;
    ROTATED_FROM: Buffer | null;
    REVOKED_AT: Date | null;
    EXPIRES_AT: Date;
    ABSOLUTE_EXPIRES_AT: Date;
    PERMISSION_EPOCH: number;
    USER_PERMISSION_EPOCH?: number;
    AD_GROUPS_JSON: string | null;
    PERMISSIONS_JSON: string | null;
    APP_ENABLED: string;
    DIRECTORY_DISABLED: string | null;
    SAM_ACCOUNT_NAME: string;
    DISPLAY_NAME: string;
  }>(
    `SELECT s.SESSION_ID, s.USER_ID, s.ROTATED_FROM, s.REVOKED_AT,
            s.EXPIRES_AT, s.ABSOLUTE_EXPIRES_AT, s.PERMISSION_EPOCH,
            u.PERMISSION_EPOCH AS USER_PERMISSION_EPOCH,
            s.AD_GROUPS_JSON, s.PERMISSIONS_JSON,
            u.APP_ENABLED, u.DIRECTORY_DISABLED, u.SAM_ACCOUNT_NAME, u.DISPLAY_NAME
     FROM DZ_USER_SESSIONS s
     JOIN DZ_USERS u ON u.USER_ID = s.USER_ID
     WHERE s.REFRESH_HASH = :1${lockClause}`,
    [refreshHash]
  );

  const row = res.rows?.[0];
  if (!row) return null;

  return {
    sessionId: rawToUuid(row.SESSION_ID),
    sessionIdRaw: row.SESSION_ID,
    userId: rawToUuid(row.USER_ID),
    userIdRaw: row.USER_ID,
    rotatedFrom: row.ROTATED_FROM,
    revokedAt: row.REVOKED_AT,
    expiresAt: row.EXPIRES_AT,
    absoluteExpiresAt: row.ABSOLUTE_EXPIRES_AT,
    permissionEpoch: row.USER_PERMISSION_EPOCH ?? row.PERMISSION_EPOCH ?? 1,
    groupSids: parseJsonStringArray(row.AD_GROUPS_JSON),
    permissions: parseJsonStringArray(row.PERMISSIONS_JSON),
    appEnabled: row.APP_ENABLED === "Y",
    directoryDisabled: row.DIRECTORY_DISABLED === "Y",
    samAccountName: row.SAM_ACCOUNT_NAME,
    displayName: row.DISPLAY_NAME,
  };
}

export async function markSessionRotated(
  conn: oracledb.Connection,
  oldSessionIdRaw: Buffer,
  newSessionIdRaw: Buffer
): Promise<boolean> {
  const res = await conn.execute(
    `UPDATE DZ_USER_SESSIONS
     SET ROTATED_FROM = :1, REVOKED_AT = SYSTIMESTAMP, REVOKED_REASON = 'ROTATED'
     WHERE SESSION_ID = :2 AND REVOKED_AT IS NULL AND ROTATED_FROM IS NULL`,
    [newSessionIdRaw, oldSessionIdRaw]
  );
  return (res.rowsAffected ?? 0) === 1;
}

export async function revokeAllUserSessions(
  conn: oracledb.Connection,
  userIdRaw: Buffer,
  reason: string
): Promise<void> {
  await conn.execute(
    `UPDATE DZ_USER_SESSIONS
     SET REVOKED_AT = SYSTIMESTAMP, REVOKED_REASON = :1
     WHERE USER_ID = :2 AND REVOKED_AT IS NULL`,
    [reason, userIdRaw]
  );
}

export async function revokeSessionById(
  conn: oracledb.Connection,
  sessionId: string,
  reason: string
): Promise<void> {
  await conn.execute(
    `UPDATE DZ_USER_SESSIONS
     SET REVOKED_AT = SYSTIMESTAMP, REVOKED_REASON = :1
     WHERE SESSION_ID = :2 AND REVOKED_AT IS NULL`,
    [reason, uuidToRaw(sessionId)]
  );
}

export async function revokeSessionByRefreshHash(
  conn: oracledb.Connection,
  refreshHash: string,
  reason: string
): Promise<string | null> {
  const existing = await findSessionByRefreshHash(conn, refreshHash, false);
  await conn.execute(
    `UPDATE DZ_USER_SESSIONS
     SET REVOKED_AT = SYSTIMESTAMP, REVOKED_REASON = :1
     WHERE REFRESH_HASH = :2 AND REVOKED_AT IS NULL`,
    [reason, refreshHash]
  );
  return existing?.sessionId ?? null;
}

export async function bumpUserPermissionEpoch(conn: oracledb.Connection, userIdRaw: Buffer): Promise<void> {
  await conn.execute(
    `UPDATE DZ_USERS SET PERMISSION_EPOCH = PERMISSION_EPOCH + 1, UPDATED_AT = SYSTIMESTAMP WHERE USER_ID = :1`,
    [userIdRaw]
  );
}

export async function bumpAllUsersPermissionEpoch(conn: oracledb.Connection): Promise<void> {
  await conn.execute(
    `UPDATE DZ_USERS SET PERMISSION_EPOCH = PERMISSION_EPOCH + 1, UPDATED_AT = SYSTIMESTAMP`
  );
}
