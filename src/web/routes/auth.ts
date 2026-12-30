import fs from "node:fs";
import path from "node:path";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { withConnection } from "../../server/db/pool.js";
import { AdDirectoryAdapter, type DirectoryPort } from "../../server/auth/ad/authenticate.js";
import { LocalJsonDirectoryAdapter } from "../../server/auth/dev/localJsonDirectory.js";
import {
  loginWithDirectory,
  refreshUserSession,
  logoutSession,
  logoutSessionByRefreshToken,
} from "../../server/services/authService.js";
import {
  recordAuditEvent,
  hashUnknownPrincipal,
  shouldLogFailedLoginAudit,
} from "../../server/services/auditService.js";
import { safeErrorMessage } from "../../server/db/errorMapper.js";
import {
  setAuthCookies,
  clearAuthCookies,
  clearPreLoginCsrfCookie,
  createPreLoginCsrfToken,
  setPreLoginCsrfCookie,
  COOKIE_AT,
  COOKIE_RT,
} from "../../server/auth/cookies.js";
import { AppError } from "../../server/domain/errors/AppError.js";
import { mapOracleError } from "../../server/db/errorMapper.js";
import { verifyAccessToken } from "../../server/auth/jwt.js";
import { createRateLimiter } from "../../server/middleware/rateLimit.js";
import { authenticateApi } from "../../server/middleware/authenticate.js";
import { getEnv } from "../../server/config/env.js";
import { isMaintenanceMode } from "../../server/services/settingsService.js";
import { LoginView } from "../views/LoginView.js";

const loginSchema = z.object({
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(256),
  next: z.string().optional(),
});

function hasUnsafeRedirectChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

export function sanitizeNextUrl(next: string | undefined): string {
  if (!next || hasUnsafeRedirectChar(next)) {
    return "/";
  }
  if (!next.startsWith("/") || next.startsWith("//")) {
    return "/";
  }
  try {
    const base = getEnv().APP_BASE_URL;
    const parsed = new URL(next, base);
    if (parsed.origin !== new URL(base).origin || !parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export function resolveDefaultDirectory(): DirectoryPort {
  const env = getEnv();
  const devPath = path.resolve("config/dev-users.json");
  const isLoopback = ["127.0.0.1", "::1", "localhost"].includes(env.HOST.trim().toLowerCase());
  if (
    env.NODE_ENV === "development" &&
    env.DEV_LOCAL_AUTH &&
    !env.LDAP_ENABLED &&
    isLoopback &&
    !env.APP_BASE_URL.startsWith("https://") &&
    fs.existsSync(devPath)
  ) {
    return new LocalJsonDirectoryAdapter(devPath);
  }
  return new AdDirectoryAdapter();
}

export function createAuthRouter(directory: DirectoryPort = resolveDefaultDirectory()): Router {
  const router = Router();
  const env = getEnv();
  const ipLimiter = createRateLimiter(env.RATE_LIMIT_LOGIN_PER_IP_PER_5MIN, 5 * 60_000);

  router.get("/login", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const loginCsrf = createPreLoginCsrfToken();
    setPreLoginCsrfCookie(res, loginCsrf);
    const html = LoginView({
      next: typeof req.query.next === "string" ? sanitizeNextUrl(req.query.next) : "/",
      reason: typeof req.query.reason === "string" ? req.query.reason : undefined,
      maintenanceMode: isMaintenanceMode(),
      loginCsrf,
    });
    res.type("html").send(String(html));
  });

  router.post("/auth/login", async (req: Request, res: Response, nextFn) => {
    const nextUrl = sanitizeNextUrl(typeof req.body?.next === "string" ? req.body.next : undefined);
    const rl = ipLimiter.check(req.ip ?? "unknown");
    if (!rl.allowed) {
      if (rl.retryAfterSec) res.setHeader("Retry-After", String(rl.retryAfterSec));
      if (req.headers.accept?.includes("application/json")) {
        res.status(429).json({
          error: { category: "LIMIT", code: "RATE_LIMITED", message: "Too many sign-in attempts from this IP. Try again shortly.", requestId: req.id },
        });
        return;
      }
      const loginCsrf = createPreLoginCsrfToken();
      setPreLoginCsrfCookie(res, loginCsrf);
      res.status(429).type("html").send(
        String(LoginView({ error: "Too many sign-in attempts from this IP. Try again shortly.", next: nextUrl, loginCsrf }))
      );
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      const loginCsrf = createPreLoginCsrfToken();
      setPreLoginCsrfCookie(res, loginCsrf);
      res.status(400).type("html").send(
        String(LoginView({ error: "Username and password are required.", next: nextUrl, loginCsrf }))
      );
      return;
    }

    try {
      const result = await withConnection((conn) =>
        loginWithDirectory(conn, directory, parsed.data.username, parsed.data.password, {
          ipAddress: req.ip ?? "unknown",
          userAgent: req.headers["user-agent"],
          requestId: req.id,
        })
      );
      clearPreLoginCsrfCookie(res);
      setAuthCookies(res, result.accessToken, result.refreshToken, result.csrfToken);
      void recordAuditEvent({
        eventCategory: "AUTH",
        eventType: "AUTH_LOGIN_SUCCESS",
        actorUsername: result.username,
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
        userAgent: req.headers["user-agent"] ?? null,
      });

      const target = sanitizeNextUrl(parsed.data.next);
      if (req.headers["hx-request"]) {
        res.setHeader("HX-Redirect", target);
        res.status(200).end();
        return;
      }
      res.redirect(303, target);
    } catch (err) {
      const actorLabel = hashUnknownPrincipal(parsed.data.username);
      const ipAddr = req.ip ?? "unknown";
      const safeReason = safeErrorMessage(err);
      if (shouldLogFailedLoginAudit(ipAddr, actorLabel)) {
        void recordAuditEvent({
          eventCategory: "AUTH",
          eventType: "AUTH_LOGIN_FAILURE",
          outcome: "FAILURE",
          actorUsername: actorLabel,
          detail: { reason: safeReason },
          requestId: req.id ? String(req.id) : null,
          ipAddress: req.ip ?? null,
          userAgent: req.headers["user-agent"] ?? null,
        });
      }
      if (req.headers.accept?.includes("application/json")) {
        return nextFn(err);
      }
      const errObj = typeof err === "object" && err !== null ? (err as Record<string, unknown>) : null;
      const errCode = typeof errObj?.code === "string" ? errObj.code : "";
      const status =
        err instanceof AppError
          ? err.statusCode
          : errObj && ("errorNum" in errObj || errCode.startsWith("NJS-"))
            ? mapOracleError(err).statusCode
            : 500;
      const loginCsrf = createPreLoginCsrfToken();
      setPreLoginCsrfCookie(res, loginCsrf);
      res.status(status).type("html").send(
        String(LoginView({ error: safeReason, next: sanitizeNextUrl(parsed.data.next), loginCsrf }))
      );
    }
  });

  router.get("/auth/refresh", async (req: Request, res: Response) => {
    const secFetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].trim().toLowerCase() : undefined;
    if (secFetchSite === "cross-site") {
      res.status(403).type("html").send("Cross-site refresh rejected.");
      return;
    }

    const rt = req.cookies?.[COOKIE_RT];
    const nextUrl = sanitizeNextUrl(typeof req.query.next === "string" ? req.query.next : "/");
    if (typeof rt !== "string" || rt.length === 0) {
      res.redirect(`/login?reason=session_expired&next=${encodeURIComponent(nextUrl)}`);
      return;
    }

    try {
      const result = await withConnection((conn) =>
        refreshUserSession(conn, rt, {
          ipAddress: req.ip ?? "unknown",
          userAgent: req.headers["user-agent"],
        })
      );
      setAuthCookies(res, result.accessToken, result.refreshToken, result.csrfToken);
      res.redirect(302, nextUrl);
    } catch (err) {
      const errObj = typeof err === "object" && err !== null ? (err as Record<string, unknown>) : null;
      const errCode = typeof errObj?.code === "string" ? errObj.code : "";
      const status =
        err instanceof AppError
          ? err.statusCode
          : errObj && ("errorNum" in errObj || errCode.startsWith("NJS-"))
            ? mapOracleError(err).statusCode
            : 500;
      // Preserve session cookies on transient DB/infrastructure outages (503)
      if (status === 503) {
        res.status(503).type("html").send("Service temporarily unavailable. Please retry in a moment.");
        return;
      }
      clearAuthCookies(res);
      res.redirect(`/login?reason=session_expired&next=${encodeURIComponent(nextUrl)}`);
    }
  });

  router.post("/auth/logout", async (req: Request, res: Response) => {
    const cookieToken = req.cookies?.[COOKIE_AT];
    const rt = req.cookies?.[COOKIE_RT];
    const claims = typeof cookieToken === "string" && cookieToken.length > 0 ? verifyAccessToken(cookieToken) : null;
    if (claims?.sid) {
      await withConnection((conn) => logoutSession(conn, claims.sid)).catch(() => {});
    } else if (typeof rt === "string" && rt.length > 0) {
      await withConnection((conn) => logoutSessionByRefreshToken(conn, rt)).catch(() => {});
    }
    void recordAuditEvent({
      eventCategory: "AUTH",
      eventType: "AUTH_LOGOUT",
      actorUserId: claims?.sub ?? null,
      actorUsername: claims?.sam ?? null,
      requestId: req.id ? String(req.id) : null,
      ipAddress: req.ip ?? null,
      userAgent: req.headers["user-agent"] ?? null,
    });
    clearAuthCookies(res);
    if (req.headers["hx-request"]) {
      res.setHeader("HX-Redirect", "/login");
      res.status(200).end();
      return;
    }
    res.redirect(303, "/login");
  });

  router.get("/api/v1/auth/me", authenticateApi, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      userId: req.auth!.userId,
      username: req.auth!.username,
      displayName: req.auth!.displayName,
      permissions: req.auth!.permissions,
    });
  });

  router.get("/api/v1/auth/status", authenticateApi, (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ok: true, maintenanceMode: isMaintenanceMode() });
  });

  return router;
}
