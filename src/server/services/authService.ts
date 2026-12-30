import crypto from "node:crypto";
import type oracledb from "oracledb";
import type { DirectoryPort } from "../auth/ad/authenticate.js";
import { signAccessToken } from "../auth/jwt.js";
import { createSessionCsrfToken } from "../auth/cookies.js";
import { resolveEffectivePermissions, invalidateCachedSession, invalidateCachedUserSessions } from "../auth/permissions.js";
import { getEnv } from "../config/env.js";
import { newUuidRaw } from "../db/raw.js";
import { AppError, authError, authzError } from "../domain/errors/AppError.js";
import * as identityRepo from "../repositories/identityRepo.js";
import { isMaintenanceMode } from "./settingsService.js";

function sha256Hex(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function randomToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  userId: string;
  username: string;
  displayName: string;
  permissions: string[];
}

export async function loginWithDirectory(
  conn: oracledb.Connection,
  directory: DirectoryPort,
  username: string,
  password: string,
  meta: { ipAddress: string; userAgent?: string; requestId?: string }
): Promise<LoginResult> {
  const env = getEnv();
  const sam = username.trim();

  // Pre-bind throttle keyed per (username, ipAddress) & excluding THROTTLED_PRE_BIND so attackers cannot infinitely extend victim lockouts
  const recentFails = await identityRepo.countRecentFailedAttempts(conn, sam, 15, meta.ipAddress);
  if (recentFails >= 5) {
    await identityRepo.recordLoginAttempt(conn, {
      samAccountName: sam,
      ipAddress: meta.ipAddress,
      outcome: "THROTTLED_PRE_BIND",
      subCode: null,
      requestId: meta.requestId,
    });
    await conn.commit();
    throw new AppError(
      "AUTHENTICATION",
      "AUTH_THROTTLED",
      "Too many failed attempts. Wait 15 minutes before retrying.",
      429
    );
  }

  const adRes = await directory.authenticate(sam, password);
  if (!adRes.ok) {
    await identityRepo.recordLoginAttempt(conn, {
      samAccountName: sam,
      ipAddress: meta.ipAddress,
      outcome: adRes.errorCode,
      subCode: adRes.subCode,
      requestId: meta.requestId,
    });
    await conn.commit();
    throw new AppError("AUTHENTICATION", adRes.errorCode, adRes.message, adRes.httpStatus);
  }

  const dbUser = await identityRepo.upsertUserFromDirectory(conn, adRes.user);
  if (!dbUser.appEnabled) {
    await identityRepo.recordLoginAttempt(conn, {
      samAccountName: adRes.user.samAccountName,
      ipAddress: meta.ipAddress,
      outcome: "APP_DISABLED",
      subCode: null,
      requestId: meta.requestId,
    });
    await conn.commit();
    throw authzError("Your DataZen access has been disabled by an administrator.", "AUTH_APP_DISABLED");
  }

  const mappedRoles = await identityRepo.findMappingsBySids(conn, adRes.user.groupSids);
  const overrides = await identityRepo.findUserOverrides(conn, dbUser.userIdRaw);
  const { roleCodes, permissions } = resolveEffectivePermissions(mappedRoles, overrides);

  if (isMaintenanceMode() && !permissions.includes("admin.surface") && !permissions.includes("role.manage")) {
    await identityRepo.recordLoginAttempt(conn, {
      samAccountName: adRes.user.samAccountName,
      ipAddress: meta.ipAddress,
      outcome: "MAINTENANCE_MODE",
      subCode: null,
      requestId: meta.requestId,
    });
    await conn.commit();
    throw authzError(
      "DataZen is currently in maintenance mode. Only administrators can sign in.",
      "MAINTENANCE_MODE"
    );
  }

  if (env.LDAP_REQUIRE_ENTITLEMENT && roleCodes.length === 0) {
    await identityRepo.recordLoginAttempt(conn, {
      samAccountName: adRes.user.samAccountName,
      ipAddress: meta.ipAddress,
      outcome: "NOT_ENTITLED",
      subCode: null,
      requestId: meta.requestId,
    });
    await conn.commit();
    throw authzError(
      `Your account is valid, but you have not been granted access to DataZen. Contact the reporting team and quote ${meta.requestId ?? "support"}.`,
      "AUTH_NOT_ENTITLED"
    );
  }

  const refreshToken = randomToken();
  const { sessionId } = await identityRepo.insertSession(conn, {
    userIdRaw: dbUser.userIdRaw,
    refreshHash: sha256Hex(refreshToken),
    groupSids: adRes.user.groupSids,
    permissions,
    permissionEpoch: dbUser.permissionEpoch,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    refreshTtlSec: env.SESSION_REFRESH_TTL_SEC,
    absoluteExpiresAt: new Date(Date.now() + env.SESSION_ABSOLUTE_TTL_SEC * 1000),
  });
  const csrfToken = createSessionCsrfToken(sessionId);

  await identityRepo.recordLoginAttempt(conn, {
    samAccountName: adRes.user.samAccountName,
    ipAddress: meta.ipAddress,
    outcome: "SUCCESS",
    subCode: null,
    requestId: meta.requestId,
  });

  await conn.commit();

  const accessToken = signAccessToken({
    sub: dbUser.userId,
    sid: sessionId,
    ep: dbUser.permissionEpoch,
    sam: dbUser.samAccountName,
    name: dbUser.displayName,
    perm: permissions,
  });

  return {
    accessToken,
    refreshToken,
    csrfToken,
    userId: dbUser.userId,
    username: dbUser.samAccountName,
    displayName: dbUser.displayName,
    permissions,
  };
}

export async function refreshUserSession(
  conn: oracledb.Connection,
  refreshToken: string,
  meta: { ipAddress: string; userAgent?: string }
): Promise<LoginResult> {
  const env = getEnv();
  const session = await identityRepo.findSessionByRefreshHash(conn, sha256Hex(refreshToken), true);
  if (!session) {
    throw authError("Invalid refresh token", "AUTH_TOKEN_INVALID");
  }

  // Reuse detection: if token was already rotated or revoked, revoke entire user chain
  if (session.rotatedFrom || session.revokedAt) {
    await identityRepo.revokeAllUserSessions(conn, session.userIdRaw, "SESSION_REUSE_DETECTED");
    await conn.commit();
    invalidateCachedUserSessions(session.userId);
    throw authError("Session reuse detected; all sessions revoked", "AUTH_SESSION_REVOKED");
  }

  const now = Date.now();
  if (now >= session.expiresAt.getTime() || now >= session.absoluteExpiresAt.getTime()) {
    throw authError("Session expired", "AUTH_TOKEN_EXPIRED");
  }
  if (!session.appEnabled || session.directoryDisabled) {
    throw authzError("Account disabled", "AUTH_APP_DISABLED");
  }

  // Re-resolve permissions from current AD mappings and overrides on every refresh
  const mappedRoles = await identityRepo.findMappingsBySids(conn, session.groupSids);
  const overrides = await identityRepo.findUserOverrides(conn, session.userIdRaw);
  const { roleCodes, permissions } = resolveEffectivePermissions(mappedRoles, overrides);

  if (env.LDAP_ENABLED && env.LDAP_REQUIRE_ENTITLEMENT && roleCodes.length === 0) {
    await identityRepo.revokeAllUserSessions(conn, session.userIdRaw, "NOT_ENTITLED");
    await conn.commit();
    invalidateCachedUserSessions(session.userId);
    throw authzError("Your DataZen role entitlement has been removed.", "AUTH_NOT_ENTITLED");
  }

  const effectivePerms = permissions;

  if (isMaintenanceMode() && !effectivePerms.includes("admin.surface") && !effectivePerms.includes("role.manage")) {
    throw authzError("DataZen is currently in maintenance mode.", "MAINTENANCE_MODE");
  }

  const { uuid: newSessionId, raw: newSessionIdRaw } = newUuidRaw();
  // Atomic rotation guard before issuing new session
  const rotated = await identityRepo.markSessionRotated(conn, session.sessionIdRaw, newSessionIdRaw);
  if (!rotated) {
    await identityRepo.revokeAllUserSessions(conn, session.userIdRaw, "SESSION_REUSE_DETECTED");
    await conn.commit();
    invalidateCachedUserSessions(session.userId);
    throw authError("Session reuse detected; all sessions revoked", "AUTH_SESSION_REVOKED");
  }

  const newRefreshToken = randomToken();
  const csrfToken = createSessionCsrfToken(newSessionId);
  await identityRepo.insertSession(conn, {
    sessionId: newSessionId,
    sessionIdRaw: newSessionIdRaw,
    userIdRaw: session.userIdRaw,
    refreshHash: sha256Hex(newRefreshToken),
    groupSids: session.groupSids,
    permissions: effectivePerms,
    permissionEpoch: session.permissionEpoch,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    refreshTtlSec: env.SESSION_REFRESH_TTL_SEC,
    absoluteExpiresAt: session.absoluteExpiresAt,
  });

  await conn.commit();
  invalidateCachedSession(session.sessionId);

  const accessToken = signAccessToken({
    sub: session.userId,
    sid: newSessionId,
    ep: session.permissionEpoch,
    sam: session.samAccountName,
    name: session.displayName,
    perm: effectivePerms,
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
    csrfToken,
    userId: session.userId,
    username: session.samAccountName,
    displayName: session.displayName,
    permissions: effectivePerms,
  };
}

export async function logoutSession(conn: oracledb.Connection, sessionId: string): Promise<void> {
  await identityRepo.revokeSessionById(conn, sessionId, "LOGOUT");
  await conn.commit();
  invalidateCachedSession(sessionId);
}

export async function logoutSessionByRefreshToken(conn: oracledb.Connection, refreshToken: string): Promise<void> {
  const sid = await identityRepo.revokeSessionByRefreshHash(conn, sha256Hex(refreshToken), "LOGOUT");
  await conn.commit();
  if (sid) invalidateCachedSession(sid);
}
