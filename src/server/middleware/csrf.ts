import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { COOKIE_CSRF } from "../auth/cookies.js";
import { AppError } from "../domain/errors/AppError.js";
import { getEnv } from "../config/env.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    return next();
  }

  // Sign-in has no session yet; verify same-origin when Origin/Referer is supplied
  if (req.path === "/auth/login") {
    const env = getEnv();
    const allowedOrigins = new Set<string>([
      new URL(env.APP_BASE_URL).origin,
      ...env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
    ]);
    const host = req.get("host");
    if (host) {
      allowedOrigins.add(`${req.protocol}://${host}`);
      allowedOrigins.add(`http://${host}`);
      allowedOrigins.add(`https://${host}`);
    }
    const xfHost = req.get("x-forwarded-host");
    if (xfHost) {
      const firstHost = xfHost.split(",")[0]!.trim();
      if (firstHost) {
        allowedOrigins.add(`http://${firstHost}`);
        allowedOrigins.add(`https://${firstHost}`);
      }
    }

    const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : undefined;
    const origin = rawOrigin && rawOrigin !== "null" ? rawOrigin : undefined;
    const referer = typeof req.headers.referer === "string" ? req.headers.referer.trim() : undefined;
    if (origin && !allowedOrigins.has(origin)) {
      throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-origin login request rejected", 403);
    }
    if (!origin && referer) {
      let refOrigin = "";
      try {
        refOrigin = new URL(referer).origin;
      } catch {
        throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Invalid referer on login", 403);
      }
      if (!allowedOrigins.has(refOrigin)) {
        throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Cross-origin login request rejected", 403);
      }
    }
    return next();
  }

  const cookieToken = req.cookies?.[COOKIE_CSRF];
  const headerToken = req.headers["x-dz-csrf"];
  const bodyToken = typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>)._csrf : undefined;
  const supplied = typeof headerToken === "string" && headerToken.length > 0 ? headerToken : bodyToken;

  if (
    typeof cookieToken !== "string" ||
    typeof supplied !== "string" ||
    cookieToken.length === 0 ||
    cookieToken.length !== supplied.length
  ) {
    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing or invalid CSRF token", 403);
  }

  const match = crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(supplied));
  if (!match) {
    throw new AppError("AUTHORIZATION", "CSRF_REJECTED", "Missing or invalid CSRF token", 403);
  }

  next();
}
