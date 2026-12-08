import { AsyncLocalStorage } from "node:async_hooks";
import type { Request, Response, NextFunction } from "express";
import { verifyAccessToken, type AccessTokenClaims } from "../auth/jwt.js";
import { clearAuthCookies, COOKIE_AT, COOKIE_CSRF, COOKIE_RT } from "../auth/cookies.js";
import { authError, authzError } from "../domain/errors/AppError.js";
import { isMaintenanceMode } from "../services/settingsService.js";

const authPermsStorage = new AsyncLocalStorage<string[]>();

export function isAdminPermissions(perms?: readonly string[]): boolean {
  return Boolean(perms?.includes("role.manage") || perms?.includes("admin.surface"));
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

export function authenticateApi(req: Request, res: Response, next: NextFunction): void {
  const claims = extractClaims(req);
  if (!claims) {
    throw authError("Authentication required", "AUTH_TOKEN_EXPIRED");
  }
  if (isMaintenanceMode() && !claims.perm.includes("admin.surface")) {
    clearAuthCookies(res);
    throw authError("DataZen is currently in maintenance mode. Only administrators can access the system.", "MAINTENANCE_MODE");
  }
  req.auth = {
    userId: claims.sub,
    sessionId: claims.sid,
    username: claims.sam,
    displayName: claims.name,
    permissions: claims.perm,
    csrfToken: typeof req.cookies?.[COOKIE_CSRF] === "string" ? req.cookies[COOKIE_CSRF] : "",
  };
  authPermsStorage.run(req.auth.permissions, () => next());
}

export function authenticatePage(req: Request, res: Response, next: NextFunction): void {
  const claims = extractClaims(req);
  if (claims) {
    if (isMaintenanceMode() && !claims.perm.includes("admin.surface")) {
      clearAuthCookies(res);
      res.redirect("/login?reason=maintenance");
      return;
    }
    req.auth = {
      userId: claims.sub,
      sessionId: claims.sid,
      username: claims.sam,
      displayName: claims.name,
      permissions: claims.perm,
      csrfToken: typeof req.cookies?.[COOKIE_CSRF] === "string" ? req.cookies[COOKIE_CSRF] : "",
    };
    return authPermsStorage.run(req.auth.permissions, () => next());
  }

  const target = encodeURIComponent(req.originalUrl || "/");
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
