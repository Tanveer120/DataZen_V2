import path from "node:path";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import { getEnv } from "./server/config/env.js";
import { getLogger } from "./server/config/logger.js";
import { requestId } from "./server/middleware/requestId.js";
import { createRateLimiter } from "./server/middleware/rateLimit.js";
import { csrfProtection } from "./server/middleware/csrf.js";
import { flashMiddleware } from "./server/middleware/flash.js";
import { authenticatePage, isAdminPermissions } from "./server/middleware/authenticate.js";
import { COOKIE_AT } from "./server/auth/cookies.js";
import { verifyAccessToken } from "./server/auth/jwt.js";
import { notFoundHandler, errorHandler } from "./server/middleware/errorHandler.js";
import { withConnection, getPoolStats } from "./server/db/pool.js";
import { createAuthRouter } from "./web/routes/auth.js";
import { createAdminIdentityRouter } from "./web/routes/adminIdentity.js";
import { createReportsRouter } from "./web/routes/reports.js";
import { createRunnerRouter } from "./web/routes/runner.js";
import { createExportsRouter } from "./web/routes/exports.js";
import { createTemplatesRouter } from "./web/routes/templates.js";
import { createSqlBuilderRouter } from "./web/routes/sqlBuilder.js";
import { createVisualBuilderRouter } from "./web/routes/visualBuilder.js";
import { createAdminReportsRouter } from "./web/routes/adminReports.js";
import { createAdminOpsRouter } from "./web/routes/adminOps.js";
import { createBrowseRouter } from "./web/routes/browse.js";
import { createDashboardsRouter } from "./web/routes/dashboards.js";
import { createExecutionApiRouter } from "./api/executionRoutes.js";
import { DashboardView } from "./web/views/DashboardView.js";

export function createApp(): express.Express {
  const env = getEnv();
  const app = express();

  app.set("trust proxy", env.TRUST_PROXY);

  const isHttps = env.APP_BASE_URL.startsWith("https://");
  app.use(
    helmet({
      hsts: isHttps,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          upgradeInsecureRequests: isHttps ? [] : null,
        },
      },
    })
  );
  app.use(cors({ origin: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean), credentials: true }));
  app.use(compression());
  app.use(requestId);
  app.use(
    pinoHttp({
      logger: getLogger(),
      quietReqLogger: true,
      autoLogging: { ignore: (req) => req.url === "/api/v1/auth/status" },
      serializers: {
        req(rawReq) {
          const urlStr = typeof rawReq.url === "string" ? rawReq.url : "";
          const redactedUrl = urlStr
            .replace(/([?&](?:token|id|code|secret|password|api_?key|_?csrf|session)=)[^&]*/gi, "$1[REDACTED]")
            .replace(/(%26|%3f)(?:token|id|code|secret|password|api_?key|_?csrf|session)%3d[^&%]*/gi, "$1[REDACTED]");
          return {
            id: rawReq.id,
            method: rawReq.method,
            url: redactedUrl,
          };
        },
        res(rawRes) {
          return {
            statusCode: rawRes.statusCode,
          };
        },
      },
    })
  );
  const globalLimiter = createRateLimiter(env.RATE_LIMIT_GLOBAL_PER_MIN, 60_000);
  const statusLimiter = createRateLimiter(Math.max(env.RATE_LIMIT_GLOBAL_PER_MIN, 120), 60_000);
  app.use((req, res, next) => {
    const limiter = req.path === "/api/v1/auth/status" ? statusLimiter : globalLimiter;
    const rl = limiter.check(req.ip ?? "unknown");
    if (!rl.allowed) {
      if (rl.retryAfterSec) res.setHeader("Retry-After", String(rl.retryAfterSec));
      res.status(429).json({
        error: { category: "LIMIT", code: "RATE_LIMITED", message: "Too many requests", requestId: req.id },
      });
      return;
    }
    next();
  });
  app.use(cookieParser());
  app.use(flashMiddleware);
  const smallUrlencoded = express.urlencoded({ extended: true, limit: "256kb" });
  const largeUrlencoded = express.urlencoded({ extended: true, limit: "5mb" });
  app.use((req, res, next) => {
    const rawCookie = typeof req.cookies?.[COOKIE_AT] === "string" ? req.cookies[COOKIE_AT] : null;
    const rawBearer =
      typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
        ? req.headers.authorization.slice(7)
        : null;
    const rawToken = rawCookie ?? rawBearer;
    const hasVerifiedAuth = Boolean(rawToken && verifyAccessToken(rawToken));
    const needsLargeForm =
      hasVerifiedAuth &&
      (req.path.startsWith("/reports/") || req.path.startsWith("/exports") || req.path.startsWith("/api/"));
    if (needsLargeForm) {
      largeUrlencoded(req, res, next);
      return;
    }
    smallUrlencoded(req, res, next);
  });
  app.use(express.json({ limit: "256kb" }));

  const staticMaxAge = env.NODE_ENV === "production" ? "7d" : 0;
  app.use(
    "/css",
    express.static(path.resolve("public/css"), { maxAge: staticMaxAge })
  );
  app.use(
    "/js",
    express.static(path.resolve("public/js"), { maxAge: staticMaxAge })
  );
  app.use(
    "/fonts",
    express.static(path.resolve("public/fonts"), { maxAge: staticMaxAge })
  );

  // Health & readiness (unauthenticated — minimal status only, cached with in-flight coalescing to prevent pool exhaustion)
  let cachedHealth: { ok: boolean; expiresAt: number } | null = null;
  let healthProbePromise: Promise<boolean> | null = null;

  async function probeOracleHealth(): Promise<boolean> {
    const now = Date.now();
    if (cachedHealth && now < cachedHealth.expiresAt) {
      return cachedHealth.ok;
    }
    if (healthProbePromise) return healthProbePromise;
    healthProbePromise = (async () => {
      let ok = false;
      try {
        await withConnection(async (conn) => {
          await conn.execute("SELECT 1 FROM DUAL");
        });
        ok = true;
      } catch {
        ok = false;
      }
      cachedHealth = { ok, expiresAt: Date.now() + 5000 };
      healthProbePromise = null;
      return ok;
    })();
    return healthProbePromise;
  }

  app.get("/api/health", async (_req, res) => {
    const ok = await probeOracleHealth();
    res.json({ status: ok ? "ok" : "degraded" });
  });

  app.get("/api/ready", async (_req, res) => {
    const ok = await probeOracleHealth();
    if (ok) {
      res.json({ ready: true });
    } else {
      res.status(503).json({ ready: false });
    }
  });

  app.use(csrfProtection);
  app.use(createAuthRouter());
  app.use(createReportsRouter());
  app.use(createRunnerRouter());
  app.use(createExportsRouter());
  app.use(createTemplatesRouter());
  app.use(createSqlBuilderRouter());
  app.use(createVisualBuilderRouter());
  app.use(createExecutionApiRouter());
  app.use(createAdminIdentityRouter());
  app.use(createAdminReportsRouter());
  app.use(createAdminOpsRouter());
  app.use(createBrowseRouter());
  app.use(createDashboardsRouter());

  app.get("/admin", authenticatePage, (_req, res) => {
    res.redirect(302, "/admin/reports");
  });

  // Protected home / dashboard shell
  const renderDashboard = async (req: express.Request, res: express.Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const perms = req.auth?.permissions ?? [];
    const isAdmin = isAdminPermissions(perms);

    let status;
    if (isAdmin) {
      let oracleOk = false;
      let oracleLatencyMs: number | null = null;
      try {
        const t0 = Date.now();
        await withConnection(async (conn) => {
          await conn.execute("SELECT 1 FROM DUAL");
        });
        oracleOk = true;
        oracleLatencyMs = Date.now() - t0;
      } catch {
        oracleOk = false;
      }
      const pool = getPoolStats();
      status = {
        oracleOk,
        oracleLatencyMs,
        poolInUse: pool?.inUse ?? 0,
        poolOpen: pool?.open ?? 0,
        rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        uptimeSec: Math.floor(process.uptime()),
      };
    }

    res.type("html").send(
      String(
        DashboardView({
          csrfToken: req.auth?.csrfToken,
          username: req.auth?.displayName,
          permissions: perms,
          status,
        })
      )
    );
  };

  app.get("/", authenticatePage, renderDashboard);
  app.get("/dashboard", authenticatePage, renderDashboard);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
