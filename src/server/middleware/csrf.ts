import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import {
  COOKIE_AT,
  COOKIE_CSRF,
  COOKIE_LOGIN_CSRF,
  verifyPreLoginCsrfToken,
  verifySessionCsrfToken,
} from "../auth/cookies.js";
import { verifyAccessToken } from "../auth/jwt.js";
import { AppError } from "../domain/errors/AppError.js";
import { getEnv } from "../config/env.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function sha256Equal(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    return next();
  }

  // Sign-in has no session yet: enforce strict same-origin / pre-login CSRF protection
  if (req.path === "/auth/login") {
    const env = getEnv();
    const allowedOrigins = new Set<string>([
      new URL(env.APP_BASE_URL).origin,
      ...env.CORS_ORIGINS.split(",")
        .map((s) => s.trim())
        .filter((s) => s && s !== "*" && s.toLowerCase() !== "null"),
    ]);

    if (env.NODE_ENV !== "production") {
      const host = req.get("host");
      if (host) {
        allowedOrigins.add(`${req.protocol}://${host}`);
        allowedOrigins.add(`http://${host}`);
        allowedOrigins.add(`https://${host}`);
      }
    }

    const secFetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].trim().toLowerCase() : undefined;
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-site login request rejected", 403);
    }

    const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : undefined;
    if (rawOrigin === "null") {
      throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Null origin login request rejected", 403);
    }

    const origin = rawOrigin || undefined;
    const referer = typeof req.headers.referer === "string" ? req.headers.referer.trim() : undefined;

    if (origin) {
      if (!allowedOrigins.has(origin)) {
        throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-origin login request rejected", 403);
      }
      return next();
    }

    if (referer) {
      let refOrigin = "";
      try {
        refOrigin = new URL(referer).origin;
      } catch {
        throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Invalid referer on login", 403);
      }
      if (!allowedOrigins.has(refOrigin)) {
        throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-origin login request rejected", 403);
      }
      return next();
    }

    // Neither Origin nor Referer present: require verified pre-login CSRF cookie + body token, or same-origin Sec-Fetch-Site
    const preLoginCookie = req.cookies?.[COOKIE_LOGIN_CSRF];
    const bodyCsrf =
      typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>)._csrf : undefined;
    if (
      typeof preLoginCookie === "string" &&
      typeof bodyCsrf === "string" &&
      preLoginCookie.length > 0 &&
      sha256Equal(preLoginCookie, bodyCsrf) &&
      verifyPreLoginCsrfToken(bodyCsrf)
    ) {
      return next();
    }
    if (secFetchSite === "same-origin" || secFetchSite === "none") {
      return next();
    }

    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing origin verification on login", 403);
  }

  const secFetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].trim().toLowerCase() : undefined;
  if (secFetchSite === "cross-site") {
    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-site state-changing request rejected", 403);
  }

  const cookieToken = req.cookies?.[COOKIE_CSRF];
  const headerToken = req.headers["x-dz-csrf"];
  const bodyToken = typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>)._csrf : undefined;
  const supplied = typeof headerToken === "string" && headerToken.length > 0 ? headerToken : bodyToken;

  if (typeof cookieToken !== "string" || typeof supplied !== "string" || cookieToken.length === 0) {
    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing or invalid CSRF token", 403);
  }

  try {
    if (!sha256Equal(cookieToken, supplied)) {
      throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing or invalid CSRF token", 403);
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing or invalid CSRF token", 403);
  }

  // If an access token is present, enforce cryptographic session binding of the CSRF token
  const atCookie = req.cookies?.[COOKIE_AT];
  const authHdr = req.headers?.authorization;
  const rawJwt =
    typeof atCookie === "string" && atCookie.length > 0
      ? atCookie
      : typeof authHdr === "string" && authHdr.startsWith("Bearer ")
        ? authHdr.slice(7)
        : null;
  if (rawJwt) {
    const claims = verifyAccessToken(rawJwt);
    if (claims && !verifySessionCsrfToken(claims.sid, supplied)) {
      throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "CSRF token not bound to session", 403);
    }
  }

  next();
}
