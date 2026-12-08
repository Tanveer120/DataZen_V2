import type oracledb from "oracledb";
import { newUuidRaw, rawToUuid, uuidToRaw } from "../db/raw.js";

export interface AdminUserRow {
  userId: string;
  samAccountName: string;
  displayName: string;
  email: string | null;
  department: string | null;
  title: string | null;
  appEnabled: boolean;
  appDisabledReason: string | null;
  lastLoginAt: Date | null;
}

export interface AdminUserDetail extends AdminUserRow {
  adObjectGuid: string;
  adObjectSid: string;
  adDistinguishedName: string;
  activeSessionCount: number;
}

export interface RoleSummary {
  roleId: string;
  roleCode: string;
  roleName: string;
  isSystem: boolean;
  permissionCodes: string[];
}

export interface PermissionDef {
  permissionId: string;
  permissionCode: string;
  description: string;
  category: string;
}

export interface AdGroupMappingRow {
  mappingId: string;
  adGroupSid: string;
  adGroupDn: string | null;
  adGroupName: string;
  roleId: string;
  roleCode: string;
  isActive: boolean;
}

export interface UserOverrideRow {
  overrideId: string;
  roleId: string;
  roleCode: string;
  effect: "GRANT" | "DENY";
  reason: string | null;
}

export interface LoginAttemptRow {
  attemptId: string;
  samAccountName: string;
  ipAddress: string;
  outcome: string;
  adSubCode: string | null;
  occurredAt: Date;
}

export async function listUsers(conn: oracledb.Connection, search?: string): Promise<AdminUserRow[]> {
  const binds: unknown[] = [];
  let where = "";
  if (search && search.trim()) {
    where = `WHERE UPPER(SAM_ACCOUNT_NAME) LIKE '%' || UPPER(:1) || '%' OR UPPER(DISPLAY_NAME) LIKE '%' || UPPER(:2) || '%'`;
    binds.push(search.trim(), search.trim());
  }
  const res = await conn.execute<{
    USER_ID: Buffer;
    SAM_ACCOUNT_NAME: string;
    DISPLAY_NAME: string;
    EMAIL: string | null;
    DEPARTMENT: string | null;
    TITLE: string | null;
    APP_ENABLED: string;
    APP_DISABLED_REASON: string | null;
    LAST_LOGIN_AT: Date | null;
  }>(
    `SELECT USER_ID, SAM_ACCOUNT_NAME, DISPLAY_NAME, EMAIL, DEPARTMENT, TITLE,
            APP_ENABLED, APP_DISABLED_REASON, LAST_LOGIN_AT
     FROM DZ_USERS ${where}
     ORDER BY DISPLAY_NAME FETCH NEXT 100 ROWS ONLY`,
    binds
  );
  return (res.rows ?? []).map((r) => ({
    userId: rawToUuid(r.USER_ID),
    samAccountName: r.SAM_ACCOUNT_NAME,
    displayName: r.DISPLAY_NAME,
    email: r.EMAIL,
    department: r.DEPARTMENT,
    title: r.TITLE,
    appEnabled: r.APP_ENABLED === "Y",
    appDisabledReason: r.APP_DISABLED_REASON,
    lastLoginAt: r.LAST_LOGIN_AT,
  }));
}

export async function getUserDetail(conn: oracledb.Connection, userId: string): Promise<AdminUserDetail | null> {
  const rawId = uuidToRaw(userId);
  const res = await conn.execute<{
    USER_ID: Buffer;
    AD_OBJECT_GUID: string;
    AD_OBJECT_SID: string;
    AD_DISTINGUISHED_NAME: string;
    SAM_ACCOUNT_NAME: string;
    DISPLAY_NAME: string;
    EMAIL: string | null;
    DEPARTMENT: string | null;
    TITLE: string | null;
    APP_ENABLED: string;
    APP_DISABLED_REASON: string | null;
    LAST_LOGIN_AT: Date | null;
    ACTIVE_SESSIONS: number;
  }>(
    `SELECT u.*,
            (SELECT COUNT(*) FROM DZ_USER_SESSIONS s WHERE s.USER_ID = u.USER_ID AND s.REVOKED_AT IS NULL AND s.EXPIRES_AT > SYSTIMESTAMP) AS ACTIVE_SESSIONS
     FROM DZ_USERS u
     WHERE u.USER_ID = :1`,
    [rawId]
  );
  const r = res.rows?.[0];
  if (!r) return null;
  return {
    userId: rawToUuid(r.USER_ID),
    adObjectGuid: r.AD_OBJECT_GUID,
    adObjectSid: r.AD_OBJECT_SID,
    adDistinguishedName: r.AD_DISTINGUISHED_NAME,
    samAccountName: r.SAM_ACCOUNT_NAME,
    displayName: r.DISPLAY_NAME,
    email: r.EMAIL,
    department: r.DEPARTMENT,
    title: r.TITLE,
    appEnabled: r.APP_ENABLED === "Y",
    appDisabledReason: r.APP_DISABLED_REASON,
    lastLoginAt: r.LAST_LOGIN_AT,
    activeSessionCount: r.ACTIVE_SESSIONS,
  };
}

export async function countEnabledSysAdmins(conn: oracledb.Connection): Promise<number> {
  const res = await conn.execute<{ CNT: number }>(
    `SELECT COUNT(DISTINCT u.USER_ID) AS CNT
     FROM DZ_USERS u
     JOIN DZ_USER_SESSIONS s ON s.USER_ID = u.USER_ID AND s.REVOKED_AT IS NULL AND s.EXPIRES_AT > SYSTIMESTAMP
     WHERE u.APP_ENABLED = 'Y'
       AND DBMS_LOB.INSTR(s.PERMISSIONS_JSON, '"role.manage"') > 0`
  );
  return res.rows?.[0]?.CNT ?? 0;
}

export async function setUserEnabled(
  conn: oracledb.Connection,
  userId: string,
  enabled: boolean,
  reason?: string
): Promise<void> {
  const rawId = uuidToRaw(userId);
  await conn.execute(
    `UPDATE DZ_USERS SET APP_ENABLED = :1, APP_DISABLED_REASON = :2, UPDATED_AT = SYSTIMESTAMP WHERE USER_ID = :3`,
    [enabled ? "Y" : "N", enabled ? null : reason ?? "Disabled by administrator", rawId]
  );
}

export async function listRolesAndPermissions(
  conn: oracledb.Connection
): Promise<{ roles: RoleSummary[]; permissions: PermissionDef[] }> {
  const permsRes = await conn.execute<{
    PERMISSION_ID: Buffer;
    PERMISSION_CODE: string;
    DESCRIPTION: string;
    CATEGORY: string;
  }>(`SELECT PERMISSION_ID, PERMISSION_CODE, DESCRIPTION, CATEGORY FROM DZ_PERMISSIONS ORDER BY CATEGORY, PERMISSION_CODE`);

  const rolesRes = await conn.execute<{
    ROLE_ID: Buffer;
    ROLE_CODE: string;
    ROLE_NAME: string;
    IS_SYSTEM: string;
    PERMISSION_CODE: string | null;
  }>(
    `SELECT r.ROLE_ID, r.ROLE_CODE, r.ROLE_NAME, r.IS_SYSTEM, p.PERMISSION_CODE
     FROM DZ_ROLES r
     LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
     LEFT JOIN DZ_PERMISSIONS p ON p.PERMISSION_ID = rp.PERMISSION_ID
     ORDER BY r.ROLE_CODE`
  );

  const roleMap = new Map<string, RoleSummary>();
  for (const row of rolesRes.rows ?? []) {
    const id = rawToUuid(row.ROLE_ID);
    const entry = roleMap.get(id) ?? {
      roleId: id,
      roleCode: row.ROLE_CODE,
      roleName: row.ROLE_NAME,
      isSystem: row.IS_SYSTEM === "Y",
      permissionCodes: [],
    };
    if (row.PERMISSION_CODE) entry.permissionCodes.push(row.PERMISSION_CODE);
    roleMap.set(id, entry);
  }

  return {
    roles: [...roleMap.values()],
    permissions: (permsRes.rows ?? []).map((p) => ({
      permissionId: rawToUuid(p.PERMISSION_ID),
      permissionCode: p.PERMISSION_CODE,
      description: p.DESCRIPTION,
      category: p.CATEGORY,
    })),
  };
}

export async function createRole(
  conn: oracledb.Connection,
  input: { roleCode: string; roleName: string; description?: string }
): Promise<string> {
  const existing = await conn.execute<{ CNT: number }>(
    `SELECT COUNT(*) AS CNT FROM DZ_ROLES WHERE UPPER(ROLE_CODE) = UPPER(:1)`,
    [input.roleCode]
  );
  if ((existing.rows?.[0]?.CNT ?? 0) > 0) {
    throw new Error(`Role code "${input.roleCode}" already exists.`);
  }
  const { uuid, raw } = newUuidRaw();
  await conn.execute(
    `INSERT INTO DZ_ROLES (ROLE_ID, ROLE_CODE, ROLE_NAME, DESCRIPTION, IS_SYSTEM, IS_ACTIVE)
     VALUES (:1, :2, :3, :4, 'N', 'Y')`,
    [raw, input.roleCode.toUpperCase(), input.roleName, input.description ?? null]
  );
  return uuid;
}

export async function replaceRolePermissions(
  conn: oracledb.Connection,
  roleId: string,
  permissionCodes: string[]
): Promise<void> {
  const roleRaw = uuidToRaw(roleId);
  await conn.execute(`DELETE FROM DZ_ROLE_PERMISSIONS WHERE ROLE_ID = :1`, [roleRaw]);
  if (permissionCodes.length === 0) return;

  const placeholders = permissionCodes.map((_, i) => `:${i + 2}`).join(",");
  await conn.execute(
    `INSERT INTO DZ_ROLE_PERMISSIONS (ROLE_ID, PERMISSION_ID)
     SELECT :1, PERMISSION_ID FROM DZ_PERMISSIONS WHERE PERMISSION_CODE IN (${placeholders})`,
    [roleRaw, ...permissionCodes]
  );
}

export async function listGroupMappings(conn: oracledb.Connection): Promise<AdGroupMappingRow[]> {
  const res = await conn.execute<{
    MAPPING_ID: Buffer;
    AD_GROUP_SID: string;
    AD_GROUP_DN: string | null;
    AD_GROUP_NAME: string;
    ROLE_ID: Buffer;
    ROLE_CODE: string;
    IS_ACTIVE: string;
  }>(
    `SELECT m.MAPPING_ID, m.AD_GROUP_SID, m.AD_GROUP_DN, m.AD_GROUP_NAME, m.ROLE_ID, r.ROLE_CODE, m.IS_ACTIVE
     FROM DZ_AD_GROUP_ROLE_MAPPINGS m
     JOIN DZ_ROLES r ON r.ROLE_ID = m.ROLE_ID
     ORDER BY m.AD_GROUP_NAME`
  );
  return (res.rows ?? []).map((r) => ({
    mappingId: rawToUuid(r.MAPPING_ID),
    adGroupSid: r.AD_GROUP_SID,
    adGroupDn: r.AD_GROUP_DN,
    adGroupName: r.AD_GROUP_NAME,
    roleId: rawToUuid(r.ROLE_ID),
    roleCode: r.ROLE_CODE,
    isActive: r.IS_ACTIVE === "Y",
  }));
}

export async function upsertGroupMapping(
  conn: oracledb.Connection,
  input: { adGroupSid: string; adGroupName: string; adGroupDn?: string; roleId: string; createdBy: string }
): Promise<void> {
  const { raw: mappingId } = newUuidRaw();
  const roleRaw = uuidToRaw(input.roleId);
  const actorRaw = uuidToRaw(input.createdBy);

  await conn.execute(
    `MERGE INTO DZ_AD_GROUP_ROLE_MAPPINGS m
     USING (SELECT :1 AS SID, :2 AS ROLE_ID FROM DUAL) s
     ON (m.AD_GROUP_SID = s.SID AND m.ROLE_ID = s.ROLE_ID)
     WHEN MATCHED THEN UPDATE SET m.IS_ACTIVE = 'Y', m.AD_GROUP_NAME = :3, m.AD_GROUP_DN = :4
     WHEN NOT MATCHED THEN INSERT (MAPPING_ID, AD_GROUP_SID, AD_GROUP_DN, AD_GROUP_NAME, ROLE_ID, IS_ACTIVE, CREATED_BY)
       VALUES (:5, :6, :7, :8, :9, 'Y', :10)`,
    [
      input.adGroupSid,
      roleRaw,
      input.adGroupName,
      input.adGroupDn ?? null,
      mappingId,
      input.adGroupSid,
      input.adGroupDn ?? null,
      input.adGroupName,
      roleRaw,
      actorRaw,
    ]
  );
}

export async function toggleGroupMapping(conn: oracledb.Connection, mappingId: string, active: boolean): Promise<void> {
  await conn.execute(
    `UPDATE DZ_AD_GROUP_ROLE_MAPPINGS SET IS_ACTIVE = :1 WHERE MAPPING_ID = :2`,
    [active ? "Y" : "N", uuidToRaw(mappingId)]
  );
}

export async function listUserOverrides(conn: oracledb.Connection, userId: string): Promise<UserOverrideRow[]> {
  const res = await conn.execute<{
    OVERRIDE_ID: Buffer;
    ROLE_ID: Buffer;
    ROLE_CODE: string;
    EFFECT: "GRANT" | "DENY";
    REASON: string | null;
  }>(
    `SELECT uo.OVERRIDE_ID, uo.ROLE_ID, r.ROLE_CODE, uo.EFFECT, uo.REASON
     FROM DZ_USER_ROLE_OVERRIDES uo
     JOIN DZ_ROLES r ON r.ROLE_ID = uo.ROLE_ID
     WHERE uo.USER_ID = :1
     ORDER BY r.ROLE_CODE`,
    [uuidToRaw(userId)]
  );
  return (res.rows ?? []).map((r) => ({
    overrideId: rawToUuid(r.OVERRIDE_ID),
    roleId: rawToUuid(r.ROLE_ID),
    roleCode: r.ROLE_CODE,
    effect: r.EFFECT,
    reason: r.REASON,
  }));
}

export async function upsertUserOverride(
  conn: oracledb.Connection,
  input: { userId: string; roleId: string; effect: "GRANT" | "DENY"; reason?: string; actorId: string }
): Promise<void> {
  const { raw: overrideId } = newUuidRaw();
  const uRaw = uuidToRaw(input.userId);
  const rRaw = uuidToRaw(input.roleId);
  const aRaw = uuidToRaw(input.actorId);
  await conn.execute(
    `MERGE INTO DZ_USER_ROLE_OVERRIDES uo
     USING (SELECT :1 AS USER_ID, :2 AS ROLE_ID FROM DUAL) s
     ON (uo.USER_ID = s.USER_ID AND uo.ROLE_ID = s.ROLE_ID)
     WHEN MATCHED THEN UPDATE SET uo.EFFECT = :3, uo.REASON = :4
     WHEN NOT MATCHED THEN INSERT (OVERRIDE_ID, USER_ID, ROLE_ID, EFFECT, REASON, CREATED_BY)
       VALUES (:5, :6, :7, :8, :9, :10)`,
    [uRaw, rRaw, input.effect, input.reason ?? null, overrideId, uRaw, rRaw, input.effect, input.reason ?? null, aRaw]
  );
}

export async function deleteUserOverride(conn: oracledb.Connection, overrideId: string): Promise<void> {
  await conn.execute(`DELETE FROM DZ_USER_ROLE_OVERRIDES WHERE OVERRIDE_ID = :1`, [uuidToRaw(overrideId)]);
}

export async function listLoginAttempts(conn: oracledb.Connection, limit = 100): Promise<LoginAttemptRow[]> {
  const res = await conn.execute<{
    ATTEMPT_ID: Buffer;
    SAM_ACCOUNT_NAME: string;
    IP_ADDRESS: string;
    OUTCOME: string;
    AD_SUB_CODE: string | null;
    OCCURRED_AT: Date;
  }>(
    `SELECT ATTEMPT_ID, SAM_ACCOUNT_NAME, IP_ADDRESS, OUTCOME, AD_SUB_CODE, OCCURRED_AT
     FROM DZ_LOGIN_ATTEMPTS
     ORDER BY OCCURRED_AT DESC
     FETCH NEXT :1 ROWS ONLY`,
    [limit]
  );
  return (res.rows ?? []).map((r) => ({
    attemptId: rawToUuid(r.ATTEMPT_ID),
    samAccountName: r.SAM_ACCOUNT_NAME,
    ipAddress: r.IP_ADDRESS,
    outcome: r.OUTCOME,
    adSubCode: r.AD_SUB_CODE,
    occurredAt: r.OCCURRED_AT,
  }));
}
