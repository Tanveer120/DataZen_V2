import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";
import type { DirectoryUser } from "../auth/ad/authenticate.js";
import type { RoleMappingInput, UserOverrideInput } from "../auth/permissions.js";

export interface DbUser {
  userId: string;
  userIdRaw: Buffer;
  samAccountName: string;
  displayName: string;
  email: string | null;
  appEnabled: boolean;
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
  permissions: string[];
  appEnabled: boolean;
  samAccountName: string;
  displayName: string;
}

export async function countRecentFailedAttempts(
  conn: oracledb.Connection,
  samAccountName: string,
  windowMinutes: number
): Promise<number> {
  const res = await conn.execute<{ CNT: number }>(
    `SELECT COUNT(*) AS CNT
     FROM DZ_LOGIN_ATTEMPTS
     WHERE UPPER(SAM_ACCOUNT_NAME) = UPPER(:1)
       AND OUTCOME != 'SUCCESS'
       AND OCCURRED_AT > SYSTIMESTAMP - NUMTODSINTERVAL(:2, 'MINUTE')`,
    [samAccountName, windowMinutes]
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
    [raw, input.samAccountName, input.ipAddress, input.outcome, input.subCode, input.requestId ?? null]
  );
}

export async function findMappingsBySids(
  conn: oracledb.Connection,
  sids: string[]
): Promise<RoleMappingInput[]> {
  if (sids.length === 0) return [];
  const placeholders = sids.map((_, i) => `:${i + 1}`).join(",");
  const res = await conn.execute<{ ROLE_CODE: string; PERMISSION_CODE: string | null }>(
    `SELECT DISTINCT r.ROLE_CODE, p.PERMISSION_CODE
     FROM DZ_AD_GROUP_ROLE_MAPPINGS m
     JOIN DZ_ROLES r ON r.ROLE_ID = m.ROLE_ID AND r.IS_ACTIVE = 'Y'
     LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
     LEFT JOIN DZ_PERMISSIONS p ON p.PERMISSION_ID = rp.PERMISSION_ID
     WHERE m.IS_ACTIVE = 'Y'
       AND m.AD_GROUP_SID IN (${placeholders})`,
    sids
  );

  const grouped = new Map<string, string[]>();
  for (const row of res.rows ?? []) {
    const list = grouped.get(row.ROLE_CODE) ?? [];
    if (row.PERMISSION_CODE) list.push(row.PERMISSION_CODE);
    grouped.set(row.ROLE_CODE, list);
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
  const existing = await conn.execute<{ USER_ID: Buffer; APP_ENABLED: string }>(
    `SELECT USER_ID, APP_ENABLED
     FROM DZ_USERS
     WHERE AD_OBJECT_GUID = :1 OR LOWER(SAM_ACCOUNT_NAME) = LOWER(:2)
     ORDER BY CASE WHEN AD_OBJECT_GUID = :3 THEN 0 ELSE 1 END
     FETCH FIRST 1 ROWS ONLY`,
    [dirUser.objectGuid, dirUser.samAccountName, dirUser.objectGuid]
  );

  if (existing.rows && existing.rows.length > 0) {
    const row = existing.rows[0]!;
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
    };
  }

  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_USERS (
       USER_ID, AD_OBJECT_GUID, AD_OBJECT_SID, AD_DISTINGUISHED_NAME,
       SAM_ACCOUNT_NAME, USER_PRINCIPAL_NAME, DISPLAY_NAME, EMAIL, DEPARTMENT, TITLE,
       AUTH_SOURCE, APP_ENABLED, DIRECTORY_DISABLED, LAST_DIRECTORY_SYNC_AT, LAST_LOGIN_AT
     ) VALUES (
       :1, :2, :3, :4, :5, :6, :7, :8, :9, :10, 'AD', 'Y', 'N', SYSTIMESTAMP, SYSTIMESTAMP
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
  };
}

export async function insertSession(
  conn: oracledb.Connection,
  input: {
    userIdRaw: Buffer;
    refreshHash: string;
    groupSids: string[];
    permissions: string[];
    ipAddress: string;
    userAgent?: string;
    refreshTtlSec: number;
    absoluteExpiresAt?: Date;
  }
): Promise<{ sessionId: string; sessionIdRaw: Buffer }> {
  const { uuid, raw } = newUuidRaw();
  const expiresAt = new Date(Date.now() + input.refreshTtlSec * 1000);
  const absExpires = input.absoluteExpiresAt ?? new Date(Date.now() + 12 * 3600 * 1000);

  await conn.execute(
    `INSERT INTO DZ_USER_SESSIONS (
       SESSION_ID, USER_ID, REFRESH_HASH, AD_GROUPS_JSON, PERMISSIONS_JSON,
       PERMISSION_EPOCH, IP_ADDRESS, USER_AGENT, EXPIRES_AT, ABSOLUTE_EXPIRES_AT
     ) VALUES (:1, :2, :3, :4, :5, 1, :6, :7, :8, :9)`,
    [
      raw,
      input.userIdRaw,
      input.refreshHash,
      JSON.stringify(input.groupSids),
      JSON.stringify(input.permissions),
      input.ipAddress,
      input.userAgent ?? null,
      expiresAt,
      absExpires,
    ]
  );

  return { sessionId: uuid, sessionIdRaw: raw };
}

export async function findSessionByRefreshHash(
  conn: oracledb.Connection,
  refreshHash: string
): Promise<DbSession | null> {
  const res = await conn.execute<{
    SESSION_ID: Buffer;
    USER_ID: Buffer;
    ROTATED_FROM: Buffer | null;
    REVOKED_AT: Date | null;
    EXPIRES_AT: Date;
    ABSOLUTE_EXPIRES_AT: Date;
    PERMISSION_EPOCH: number;
    PERMISSIONS_JSON: string | null;
    APP_ENABLED: string;
    SAM_ACCOUNT_NAME: string;
    DISPLAY_NAME: string;
  }>(
    `SELECT s.SESSION_ID, s.USER_ID, s.ROTATED_FROM, s.REVOKED_AT,
            s.EXPIRES_AT, s.ABSOLUTE_EXPIRES_AT, s.PERMISSION_EPOCH, s.PERMISSIONS_JSON,
            u.APP_ENABLED, u.SAM_ACCOUNT_NAME, u.DISPLAY_NAME
     FROM DZ_USER_SESSIONS s
     JOIN DZ_USERS u ON u.USER_ID = s.USER_ID
     WHERE s.REFRESH_HASH = :1`,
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
    permissionEpoch: row.PERMISSION_EPOCH,
    permissions: row.PERMISSIONS_JSON ? (JSON.parse(row.PERMISSIONS_JSON) as string[]) : [],
    appEnabled: row.APP_ENABLED === "Y",
    samAccountName: row.SAM_ACCOUNT_NAME,
    displayName: row.DISPLAY_NAME,
  };
}

export async function markSessionRotated(
  conn: oracledb.Connection,
  oldSessionIdRaw: Buffer,
  newSessionIdRaw: Buffer
): Promise<void> {
  await conn.execute(
    `UPDATE DZ_USER_SESSIONS
     SET ROTATED_FROM = :1, REVOKED_AT = SYSTIMESTAMP, REVOKED_REASON = 'ROTATED'
     WHERE SESSION_ID = :2`,
    [newSessionIdRaw, oldSessionIdRaw]
  );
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
