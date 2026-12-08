import fs from "node:fs";
import path from "node:path";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { withConnection } from "../../server/db/pool.js";
import { AdDirectoryAdapter, type DirectoryPort } from "../../server/auth/ad/authenticate.js";
import { LocalJsonDirectoryAdapter } from "../../server/auth/dev/localJsonDirectory.js";
import { loginWithDirectory, refreshUserSession, logoutSession } from "../../server/services/authService.js";
import { recordAuditEvent } from "../../server/services/auditService.js";
import { setAuthCookies, clearAuthCookies, COOKIE_AT, COOKIE_RT } from "../../server/auth/cookies.js";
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

export function sanitizeNextUrl(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return "/";
  }
  return next;
}

function resolveDefaultDirectory(): DirectoryPort {
  const env = getEnv();
  const devPath = path.resolve("config/dev-users.json");
  if (env.NODE_ENV !== "production" && !env.LDAP_ENABLED && fs.existsSync(devPath)) {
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
    const html = LoginView({
      next: typeof req.query.next === "string" ? req.query.next : "/",
      reason: typeof req.query.reason === "string" ? req.query.reason : undefined,
      maintenanceMode: isMaintenanceMode(),
    });
    res.type("html").send(String(html));
  });

  router.post("/auth/login", async (req: Request, res: Response, nextFn) => {
    const rl = ipLimiter.check(req.ip ?? "unknown");
    if (!rl.allowed) {
      if (rl.retryAfterSec) res.setHeader("Retry-After", String(rl.retryAfterSec));
      res.status(429).type("html").send(
        String(LoginView({ error: "Too many sign-in attempts from this IP. Try again shortly." }))
      );
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).type("html").send(String(LoginView({ error: "Username and password are required." })));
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
      setAuthCookies(res, result.accessToken, result.refreshToken, result.csrfToken);
      void recordAuditEvent({
        eventCategory: "AUTH",
        eventType: "AUTH_LOGIN_SUCCESS",
        actorUsername: parsed.data.username,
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
      void recordAuditEvent({
        eventCategory: "AUTH",
        eventType: "AUTH_LOGIN_FAILURE",
        outcome: "FAILURE",
        actorUsername: parsed.data.username,
        detail: { reason: (err as Error).message },
        requestId: req.id ? String(req.id) : null,
        ipAddress: req.ip ?? null,
        userAgent: req.headers["user-agent"] ?? null,
      });
      if (req.headers.accept?.includes("application/json")) {
        return nextFn(err);
      }
      const message = err instanceof Error ? err.message : "Sign-in failed";
      const status = (err as { statusCode?: number }).statusCode ?? 401;
      res.status(status).type("html").send(
        String(LoginView({ error: message, next: sanitizeNextUrl(parsed.data.next) }))
      );
    }
  });

  router.get("/auth/refresh", async (req: Request, res: Response) => {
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
    } catch {
      clearAuthCookies(res);
      res.redirect(`/login?reason=session_expired&next=${encodeURIComponent(nextUrl)}`);
    }
  });

  router.post("/auth/logout", async (req: Request, res: Response) => {
    const cookieToken = req.cookies?.[COOKIE_AT];
    const claims = typeof cookieToken === "string" && cookieToken.length > 0 ? verifyAccessToken(cookieToken) : null;
    if (claims?.sid) {
      await withConnection((conn) => logoutSession(conn, claims.sid)).catch(() => {});
    }
    clearAuthCookies(res);
    if (req.headers["hx-request"]) {
      res.setHeader("HX-Redirect", "/login");
      res.status(200).end();
      return;
    }
    res.redirect(303, "/login");
  });

  router.get("/api/v1/auth/me", authenticateApi, (req: Request, res: Response) => {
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
