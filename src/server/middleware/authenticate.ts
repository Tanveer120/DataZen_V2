import { AsyncLocalStorage } from "node:async_hooks";
import type { Request, Response, NextFunction } from "express";
import { verifyAccessToken, type AccessTokenClaims } from "../auth/jwt.js";
import { clearAuthCookies, COOKIE_AT, COOKIE_CSRF, COOKIE_RT } from "../auth/cookies.js";
import { getCachedSession, getSessionCacheGeneration, setCachedSession } from "../auth/permissions.js";
import { withConnection } from "../db/pool.js";
import { findSessionAuthState } from "../repositories/identityRepo.js";
import { authError, authzError } from "../domain/errors/AppError.js";
import { isMaintenanceMode } from "../services/settingsService.js";

const authPermsStorage = new AsyncLocalStorage<string[]>();

export function isAdminPermissions(perms?: readonly string[]): boolean {
  return Boolean(perms?.includes("role.manage") || perms?.includes("admin.surface"));
}

/**
 * Only SYS_ADMIN / role.manage or explicit report.access.all bypass per-report ACLs and sensitive columns.
 * Broad UI navigation permissions like admin.surface (e.g. AUDITOR / REPORT_ADMIN) must NOT bypass data controls.
 */
export function isDataAdminPermissions(perms?: readonly string[]): boolean {
  return Boolean(perms?.includes("role.manage") || perms?.includes("report.access.all"));
}

export function getCurrentPermissions(): string[] {
  return authPermsStorage.getStore() ?? [];
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  username: string;
  displayName: string;
  permissions: string[];
  csrfToken: string;
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthContext;
  }
}

function extractClaims(req: Request): AccessTokenClaims | null {
  const cookieToken = req.cookies?.[COOKIE_AT];
  if (typeof cookieToken === "string" && cookieToken.length > 0) {
    return verifyAccessToken(cookieToken);
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return verifyAccessToken(authHeader.slice(7));
  }
  return null;
}

async function resolveActiveSessionPermissions(claims: AccessTokenClaims): Promise<string[] | null> {
  let state = getCachedSession(claims.sid);
  if (!state) {
    const genBefore = getSessionCacheGeneration();
    const dbState = await withConnection((conn) => findSessionAuthState(conn, claims.sid));
    if (!dbState) return null;
    const entry = { ...dbState, userId: claims.sub };
    setCachedSession(claims.sid, entry, 15, genBefore);
    state = getCachedSession(claims.sid) ?? { ...entry, expiresAt: Date.now() + 15_000 };
  }

  if (
    state.revoked ||
    !state.appEnabled ||
    state.directoryDisabled ||
    Date.now() >= state.expiresAtMs ||
    state.permissionEpoch !== claims.ep
  ) {
    return null;
  }

  return state.permissions;
}

function isAllowedDuringMaintenance(perms: readonly string[]): boolean {
  return perms.includes("admin.surface") || perms.includes("role.manage");
}

export async function authenticateApi(req: Request, res: Response, next: NextFunction): Promise<void> {
  const claims = extractClaims(req);
  if (!claims) {
    throw authError("Authentication required", "AUTH_TOKEN_EXPIRED");
  }

  const effectivePerms = await resolveActiveSessionPermissions(claims);
  if (!effectivePerms) {
    clearAuthCookies(res);
    throw authError("Session revoked or expired", "AUTH_SESSION_REVOKED");
  }

  if (isMaintenanceMode() && !isAllowedDuringMaintenance(effectivePerms)) {
    clearAuthCookies(res);
    throw authError("DataZen is currently in maintenance mode. Only administrators can access the system.", "MAINTENANCE_MODE");
  }

  req.auth = {
    userId: claims.sub,
    sessionId: claims.sid,
    username: claims.sam,
    displayName: claims.name,
    permissions: effectivePerms,
    csrfToken: typeof req.cookies?.[COOKIE_CSRF] === "string" ? req.cookies[COOKIE_CSRF] : "",
  };
  authPermsStorage.run(req.auth.permissions, () => next());
}

export async function authenticatePage(req: Request, res: Response, next: NextFunction): Promise<void> {
  const claims = extractClaims(req);
  const target = encodeURIComponent(req.originalUrl || "/");

  if (claims) {
    const effectivePerms = await resolveActiveSessionPermissions(claims);
    if (!effectivePerms) {
      clearAuthCookies(res);
      res.redirect(`/login?reason=session_expired&next=${target}`);
      return;
    }

    if (isMaintenanceMode() && !isAllowedDuringMaintenance(effectivePerms)) {
      clearAuthCookies(res);
      res.redirect("/login?reason=maintenance");
      return;
    }

    req.auth = {
      userId: claims.sub,
      sessionId: claims.sid,
      username: claims.sam,
      displayName: claims.name,
      permissions: effectivePerms,
      csrfToken: typeof req.cookies?.[COOKIE_CSRF] === "string" ? req.cookies[COOKIE_CSRF] : "",
    };
    authPermsStorage.run(req.auth.permissions, () => next());
    return;
  }

  const hasRt = typeof req.cookies?.[COOKIE_RT] === "string" && req.cookies[COOKIE_RT].length > 0;
  if (hasRt) {
    res.redirect(`/auth/refresh?next=${target}`);
    return;
  }
  res.redirect(`/login?next=${target}`);
}

export function authorize(...requiredPermissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      throw authError();
    }
    for (const perm of requiredPermissions) {
      if (!req.auth.permissions.includes(perm)) {
        throw authzError(`Missing permission: ${perm}`);
      }
    }
    next();
  };
}
