import crypto from "node:crypto";
import type oracledb from "oracledb";
import type { DirectoryPort } from "../auth/ad/authenticate.js";
import { signAccessToken } from "../auth/jwt.js";
import { resolveEffectivePermissions, invalidateCachedSession } from "../auth/permissions.js";
import { getEnv } from "../config/env.js";
import { AppError, authError, authzError } from "../domain/errors/AppError.js";
import * as identityRepo from "../repositories/identityRepo.js";
import { syncDevUserRoleOverrides } from "../auth/dev/localJsonDirectory.js";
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

  // Pre-bind lockout DoS gate: after 5 failures in 15 min, refuse WITHOUT hitting AD
  const recentFails = await identityRepo.countRecentFailedAttempts(conn, sam, 15);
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
      "Too many failed attempts. Wait 15 minutes. If your domain account may be locked, contact IT.",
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

  if (env.NODE_ENV !== "production" && !env.LDAP_ENABLED && adRes.user.dn.startsWith("DEV_LOCAL,")) {
    await syncDevUserRoleOverrides(conn, dbUser.userIdRaw, adRes.user.groupSids);
  }

  const mappedRoles = await identityRepo.findMappingsBySids(conn, adRes.user.groupSids);
  const overrides = await identityRepo.findUserOverrides(conn, dbUser.userIdRaw);
  const { roleCodes, permissions } = resolveEffectivePermissions(mappedRoles, overrides);

  if (isMaintenanceMode() && !permissions.includes("admin.surface")) {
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
  const csrfToken = randomToken();
  const { sessionId } = await identityRepo.insertSession(conn, {
    userIdRaw: dbUser.userIdRaw,
    refreshHash: sha256Hex(refreshToken),
    groupSids: adRes.user.groupSids,
    permissions,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    refreshTtlSec: env.SESSION_REFRESH_TTL_SEC,
  });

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
    ep: 1,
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
  const session = await identityRepo.findSessionByRefreshHash(conn, sha256Hex(refreshToken));
  if (!session) {
    throw authError("Invalid refresh token", "AUTH_TOKEN_INVALID");
  }

  // Reuse detection: if token was already rotated or revoked, revoke entire user chain
  if (session.rotatedFrom || session.revokedAt) {
    await identityRepo.revokeAllUserSessions(conn, session.userIdRaw, "SESSION_REUSE_DETECTED");
    await conn.commit();
    invalidateCachedSession(session.sessionId);
    throw authError("Session reuse detected; all sessions revoked", "AUTH_SESSION_REVOKED");
  }

  const now = Date.now();
  if (now >= session.expiresAt.getTime() || now >= session.absoluteExpiresAt.getTime()) {
    throw authError("Session expired", "AUTH_TOKEN_EXPIRED");
  }
  if (!session.appEnabled) {
    throw authzError("Account disabled", "AUTH_APP_DISABLED");
  }
  if (isMaintenanceMode() && !session.permissions.includes("admin.surface")) {
    throw authzError("DataZen is currently in maintenance mode.", "MAINTENANCE_MODE");
  }

  const newRefreshToken = randomToken();
  const csrfToken = randomToken();
  const { sessionId: newSessionId, sessionIdRaw: newSessionIdRaw } = await identityRepo.insertSession(conn, {
    userIdRaw: session.userIdRaw,
    refreshHash: sha256Hex(newRefreshToken),
    groupSids: [],
    permissions: session.permissions,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    refreshTtlSec: env.SESSION_REFRESH_TTL_SEC,
    absoluteExpiresAt: session.absoluteExpiresAt,
  });

  await identityRepo.markSessionRotated(conn, session.sessionIdRaw, newSessionIdRaw);
  await conn.commit();
  invalidateCachedSession(session.sessionId);

  const accessToken = signAccessToken({
    sub: session.userId,
    sid: newSessionId,
    ep: session.permissionEpoch,
    sam: session.samAccountName,
    name: session.displayName,
    perm: session.permissions,
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
    csrfToken,
    userId: session.userId,
    username: session.samAccountName,
    displayName: session.displayName,
    permissions: session.permissions,
  };
}

export async function logoutSession(conn: oracledb.Connection, sessionId: string): Promise<void> {
  await identityRepo.revokeSessionById(conn, sessionId, "LOGOUT");
  await conn.commit();
  invalidateCachedSession(sessionId);
}
