import type oracledb from "oracledb";
import { uuidToRaw } from "../db/raw.js";
import { AppError, authzError, notFoundError, validationError } from "../domain/errors/AppError.js";
import { clearAllSessionCache } from "../auth/permissions.js";
import * as adminRepo from "../repositories/adminIdentityRepo.js";
import * as identityRepo from "../repositories/identityRepo.js";
import { insertAuditEvent } from "./auditService.js";

const SYS_ADMIN_MINIMUM_PERMS = [
  "user.manage",
  "role.manage",
  "directory.manage",
  "admin.surface",
  "settings.manage",
  "audit.view",
  "datasource.manage",
  "report.access.all",
];
const PRIVILEGED_ADMIN_PERMS = new Set([
  "user.manage",
  "role.manage",
  "directory.manage",
  "admin.surface",
  "settings.manage",
  "report.access.all",
]);

export interface IdentityAuditActor {
  actorId?: string;
  actorUsername?: string;
  actorPermissions?: readonly string[];
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function assertPrivilegeCeiling(
  actorPermissions: readonly string[] | undefined,
  targetPermissions: readonly string[],
  roleMeta?: { roleCode: string; isSystem: boolean }
): void {
  if (!actorPermissions) {
    throw authzError("Caller permissions are required for privilege delegation.");
  }
  const actorSet = new Set(actorPermissions);

  for (const perm of targetPermissions) {
    if (!actorSet.has(perm)) {
      throw authzError(`Privilege ceiling exceeded: missing permission ${perm}`);
    }
  }

  const isPrivilegedRole =
    roleMeta?.isSystem === true ||
    roleMeta?.roleCode === "SYS_ADMIN" ||
    targetPermissions.some((p) => PRIVILEGED_ADMIN_PERMS.has(p));

  if (isPrivilegedRole && !actorSet.has("role.manage")) {
    throw authzError("Only a role administrator (role.manage) may assign or modify administrative roles.");
  }
}

export async function setUserAccessEnabled(
  conn: oracledb.Connection,
  actorUserId: string,
  targetUserId: string,
  enabled: boolean,
  reason?: string,
  meta: IdentityAuditActor = {}
): Promise<void> {
  if (!enabled && actorUserId === targetUserId) {
    throw new AppError("AUTHORIZATION", "ADMIN_SELF_DISABLE_FORBIDDEN", "You cannot disable your own account.", 403);
  }

  const targetUser = await adminRepo.getUserBasicInfo(conn, targetUserId);
  if (!targetUser) {
    throw notFoundError("Target user not found.");
  }

  // Enforce privilege ceiling so delegated user.manage admins cannot disable/re-enable SYS_ADMIN accounts
  await adminRepo.lockAdminRolesForUpdate(conn);
  const targetIsAdmin = await adminRepo.isUserEffectiveAdmin(conn, targetUserId);
  if (targetIsAdmin && !meta.actorPermissions?.includes("role.manage")) {
    throw authzError("Only a role administrator (role.manage) may enable or disable administrator accounts.");
  }

  if (!enabled) {
    if (targetIsAdmin) {
      const remainingAdmins = await adminRepo.countRemainingEffectiveAdmins(conn, { excludeUserId: targetUserId });
      if (remainingAdmins < 1) {
        throw new AppError(
          "CONFLICT",
          "ADMIN_LAST_ADMIN_PROTECTED",
          "Cannot disable the last active system administrator.",
          409
        );
      }
    }
    await identityRepo.revokeAllUserSessions(conn, uuidToRaw(targetUserId), "ADMIN_DISABLED");
  }

  await adminRepo.setUserEnabled(conn, targetUserId, enabled, reason);
  await identityRepo.bumpUserPermissionEpoch(conn, uuidToRaw(targetUserId));
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_USER_STATUS_CHANGED",
      actorUserId,
      actorUsername: meta.actorUsername ?? null,
      targetType: "USER",
      targetId: targetUserId,
      detail: { action: enabled ? "USER_ENABLED" : "USER_DISABLED", enabled, reason: reason ?? null },
      requestId: meta.requestId ?? null,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function revokeAllSessionsForUser(
  conn: oracledb.Connection,
  targetUserId: string,
  meta: IdentityAuditActor = {}
): Promise<void> {
  const targetUser = await adminRepo.getUserBasicInfo(conn, targetUserId);
  if (!targetUser) {
    throw notFoundError("Target user not found.");
  }
  const targetIsAdmin = await adminRepo.isUserEffectiveAdmin(conn, targetUserId);
  if (targetIsAdmin && !meta.actorPermissions?.includes("role.manage")) {
    throw authzError("Only a role administrator (role.manage) may revoke sessions for administrator accounts.");
  }
  await identityRepo.revokeAllUserSessions(conn, uuidToRaw(targetUserId), "ADMIN_REVOKED");
  await identityRepo.bumpUserPermissionEpoch(conn, uuidToRaw(targetUserId));
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "AUTH_SESSION_REVOKED",
      actorUserId: meta.actorId ?? null,
      actorUsername: meta.actorUsername ?? null,
      targetType: "USER",
      targetId: targetUserId,
      detail: { action: "USER_SESSIONS_REVOKED" },
      requestId: meta.requestId ?? null,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function createCustomRole(
  conn: oracledb.Connection,
  input: {
    roleCode: string;
    roleName: string;
    description?: string;
    permissionCodes: string[];
    actorId?: string;
    actorUsername?: string;
    actorPermissions?: readonly string[];
    requestId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<string> {
  const code = input.roleCode.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) {
    throw validationError("Role code must be 2–64 uppercase letters, numbers, or underscores (e.g. OPS, SALES).");
  }
  const name = input.roleName.trim();
  if (!name) {
    throw validationError("Role name is required.");
  }

  if (input.permissionCodes.length === 0) {
    throw validationError("Select at least one permission for the role.");
  }
  const perms = [...new Set(input.permissionCodes)];
  assertPrivilegeCeiling(input.actorPermissions, perms);
  const unknown = await adminRepo.findUnknownPermissionCodes(conn, perms);
  if (unknown.length > 0) {
    throw validationError(`Unknown permission code(s): ${unknown.join(", ")}`);
  }

  let roleId: string;
  try {
    roleId = await adminRepo.createRole(conn, { roleCode: code, roleName: name, description: input.description?.trim() });
  } catch (err) {
    throw new AppError("CONFLICT", "ROLE_EXISTS", (err as Error).message, 409);
  }

  await adminRepo.replaceRolePermissions(conn, roleId, perms);
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_ROLE_UPDATED",
      actorUserId: input.actorId ?? null,
      actorUsername: input.actorUsername ?? null,
      targetType: "ROLE",
      targetId: roleId,
      targetLabel: code,
      detail: { action: "ROLE_CREATED", roleCode: code, roleName: name, permissionCodes: perms },
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
  return roleId;
}

export async function updateRolePermissions(
  conn: oracledb.Connection,
  _roleCode: string,
  roleId: string,
  permissionCodes: string[],
  meta: IdentityAuditActor = {}
): Promise<void> {
  const role = await adminRepo.getRoleWithPermissions(conn, roleId);
  if (!role) {
    throw notFoundError("Role not found.");
  }

  const uniquePerms = [...new Set(permissionCodes)];
  if (role.roleCode === "SYS_ADMIN") {
    for (const reqPerm of SYS_ADMIN_MINIMUM_PERMS) {
      if (!uniquePerms.includes(reqPerm)) {
        throw validationError(`SYS_ADMIN must retain core permission: ${reqPerm}`);
      }
    }
  }

  if (!meta.actorPermissions) {
    throw authzError("Caller permissions are required for privilege delegation.");
  }

  const unknown = await adminRepo.findUnknownPermissionCodes(conn, uniquePerms);
  if (unknown.length > 0) {
    throw validationError(`Unknown permission code(s): ${unknown.join(", ")}`);
  }

  assertPrivilegeCeiling(meta.actorPermissions, [...new Set([...role.permissionCodes, ...uniquePerms])], {
    roleCode: role.roleCode,
    isSystem: role.isSystem,
  });

  if (role.permissionCodes.includes("role.manage") && !uniquePerms.includes("role.manage")) {
    await adminRepo.lockAdminRolesForUpdate(conn);
    const remaining = await adminRepo.countRemainingEffectiveAdmins(conn, { excludeRoleId: roleId });
    if (remaining < 1) {
      throw new AppError(
        "CONFLICT",
        "ADMIN_LAST_ADMIN_PROTECTED",
        "Cannot remove role.manage because no other active system administrator would remain.",
        409
      );
    }
  }

  await adminRepo.replaceRolePermissions(conn, roleId, uniquePerms);
  await identityRepo.bumpAllUsersPermissionEpoch(conn);
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_ROLE_UPDATED",
      actorUserId: meta.actorId ?? null,
      actorUsername: meta.actorUsername ?? null,
      targetType: "ROLE",
      targetId: roleId,
      targetLabel: role.roleCode,
      detail: { action: "ROLE_PERMISSIONS_UPDATED", previousPermissions: role.permissionCodes, newPermissions: uniquePerms },
      requestId: meta.requestId ?? null,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function saveGroupMapping(
  conn: oracledb.Connection,
  input: {
    adGroupSid: string;
    adGroupName: string;
    adGroupDn?: string;
    roleId: string;
    actorId: string;
    actorPermissions?: readonly string[];
    actorUsername?: string;
    requestId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<void> {
  const trimmedGroupName = input.adGroupName.trim();
  if (!trimmedGroupName) {
    throw validationError("AD Group Name is required.");
  }
  if (!/^S-1-\d+(-\d+)+$/.test(input.adGroupSid.trim())) {
    throw validationError("Invalid AD Group SID format (expected S-1-...)");
  }
  const role = await adminRepo.getRoleWithPermissions(conn, input.roleId);
  if (!role) {
    throw notFoundError("Target role not found.");
  }
  if (!role.isActive) {
    throw validationError("Cannot map AD group to an inactive role.");
  }
  assertPrivilegeCeiling(input.actorPermissions, role.permissionCodes, { roleCode: role.roleCode, isSystem: role.isSystem });

  await adminRepo.upsertGroupMapping(conn, { ...input, adGroupName: trimmedGroupName, adGroupSid: input.adGroupSid.trim(), createdBy: input.actorId });
  await identityRepo.bumpAllUsersPermissionEpoch(conn);
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_AD_GROUP_MAPPED",
      actorUserId: input.actorId,
      actorUsername: input.actorUsername ?? null,
      targetType: "AD_GROUP_MAPPING",
      targetId: input.adGroupSid.trim(),
      targetLabel: `${trimmedGroupName} -> ${role.roleCode}`,
      detail: { action: "AD_GROUP_MAPPING_SAVED", adGroupSid: input.adGroupSid.trim(), adGroupName: trimmedGroupName, roleCode: role.roleCode },
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function setGroupMappingActive(
  conn: oracledb.Connection,
  mappingId: string,
  active: boolean,
  meta: IdentityAuditActor = {}
): Promise<void> {
  const mapping = await adminRepo.getGroupMappingById(conn, mappingId);
  if (!mapping) {
    throw notFoundError("AD group mapping not found.");
  }
  const role = await adminRepo.getRoleWithPermissions(conn, mapping.roleId);
  if (!role) {
    throw notFoundError("Mapped role not found.");
  }
  assertPrivilegeCeiling(meta.actorPermissions, role.permissionCodes, { roleCode: role.roleCode, isSystem: role.isSystem });

  if (!active && role.permissionCodes.includes("role.manage")) {
    await adminRepo.lockAdminRolesForUpdate(conn);
    const remaining = await adminRepo.countRemainingEffectiveAdmins(conn, { excludeMappingId: mappingId });
    if (remaining < 1) {
      throw new AppError(
        "CONFLICT",
        "ADMIN_LAST_ADMIN_PROTECTED",
        "Cannot deactivate this mapping because it leaves zero active system administrators.",
        409
      );
    }
  }

  await adminRepo.toggleGroupMapping(conn, mappingId, active);
  await identityRepo.bumpAllUsersPermissionEpoch(conn);
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_AD_GROUP_MAPPED",
      actorUserId: meta.actorId ?? null,
      actorUsername: meta.actorUsername ?? null,
      targetType: "AD_GROUP_MAPPING",
      targetId: mappingId,
      targetLabel: `${mapping.adGroupName} -> ${mapping.roleCode}`,
      detail: { action: active ? "AD_GROUP_MAPPING_ENABLED" : "AD_GROUP_MAPPING_DISABLED", adGroupSid: mapping.adGroupSid, roleCode: mapping.roleCode, active },
      requestId: meta.requestId ?? null,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function saveUserOverride(
  conn: oracledb.Connection,
  input: {
    userId: string;
    roleId: string;
    effect: "GRANT" | "DENY";
    reason?: string;
    actorId: string;
    actorPermissions?: readonly string[];
    actorUsername?: string;
    requestId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<void> {
  if (input.effect === "GRANT" && input.actorId === input.userId) {
    throw authzError("You cannot grant role overrides to your own account.");
  }

  const targetUser = await adminRepo.getUserBasicInfo(conn, input.userId);
  if (!targetUser) {
    throw notFoundError("Target user not found.");
  }
  const role = await adminRepo.getRoleWithPermissions(conn, input.roleId);
  if (!role) {
    throw notFoundError("Target role not found.");
  }
  if (!role.isActive) {
    throw validationError("Cannot assign an inactive role.");
  }

  assertPrivilegeCeiling(input.actorPermissions, role.permissionCodes, { roleCode: role.roleCode, isSystem: role.isSystem });

  if (input.effect === "DENY" && role.permissionCodes.includes("role.manage")) {
    await adminRepo.lockAdminRolesForUpdate(conn);
    const remaining = await adminRepo.countRemainingEffectiveAdmins(conn, {
      denyUserRole: { userId: input.userId, roleId: input.roleId },
    });
    if (remaining < 1) {
      throw new AppError(
        "CONFLICT",
        "ADMIN_LAST_ADMIN_PROTECTED",
        "Cannot deny this role because no other active system administrator would remain.",
        409
      );
    }
  }

  await adminRepo.upsertUserOverride(conn, input);
  await identityRepo.bumpUserPermissionEpoch(conn, uuidToRaw(input.userId));
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_USER_STATUS_CHANGED",
      actorUserId: input.actorId,
      actorUsername: input.actorUsername ?? null,
      targetType: "USER",
      targetId: input.userId,
      targetLabel: targetUser.samAccountName,
      detail: { action: "USER_ROLE_OVERRIDE_SAVED", roleId: input.roleId, roleCode: role.roleCode, effect: input.effect, reason: input.reason ?? null },
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}

export async function removeUserOverride(
  conn: oracledb.Connection,
  userId: string,
  overrideId: string,
  meta: IdentityAuditActor = {}
): Promise<void> {
  const existing = await adminRepo.getOverrideByIdScoped(conn, overrideId, userId);
  if (!existing) {
    throw notFoundError("User role override not found for this user.");
  }
  const role = await adminRepo.getRoleWithPermissions(conn, existing.roleId);
  if (!role) {
    throw notFoundError("Role not found.");
  }

  assertPrivilegeCeiling(meta.actorPermissions, role.permissionCodes, { roleCode: role.roleCode, isSystem: role.isSystem });

  if (existing.effect === "GRANT" && role.permissionCodes.includes("role.manage")) {
    await adminRepo.lockAdminRolesForUpdate(conn);
    const remaining = await adminRepo.countRemainingEffectiveAdmins(conn, { excludeOverrideId: overrideId });
    if (remaining < 1) {
      throw new AppError(
        "CONFLICT",
        "ADMIN_LAST_ADMIN_PROTECTED",
        "Cannot remove this override because no other active system administrator would remain.",
        409
      );
    }
  }

  const deleted = await adminRepo.deleteUserOverride(conn, overrideId, userId);
  if (!deleted) {
    throw notFoundError("User role override not found for this user.");
  }
  await identityRepo.bumpUserPermissionEpoch(conn, uuidToRaw(userId));
  await insertAuditEvent(
    conn,
    {
      eventCategory: "ADMIN",
      eventType: "ADMIN_USER_STATUS_CHANGED",
      actorUserId: meta.actorId ?? null,
      actorUsername: meta.actorUsername ?? null,
      targetType: "USER",
      targetId: userId,
      targetLabel: role.roleCode,
      detail: { action: "USER_ROLE_OVERRIDE_DELETED", overrideId, roleId: existing.roleId, roleCode: role.roleCode, previousEffect: existing.effect },
      requestId: meta.requestId ?? null,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    { commit: false }
  );
  await conn.commit();
  clearAllSessionCache();
}
