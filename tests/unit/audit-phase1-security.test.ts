import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import type { Request, Response } from "express";
import { validateEnv } from "../../src/server/config/env.js";
import { signAccessToken, verifyAccessToken } from "../../src/server/auth/jwt.js";
import {
  COOKIE_AT,
  COOKIE_CSRF,
  COOKIE_LOGIN_CSRF,
  createPreLoginCsrfToken,
  createSessionCsrfToken,
} from "../../src/server/auth/cookies.js";
import { clearAllSessionCache, setCachedSession } from "../../src/server/auth/permissions.js";
import { authenticateApi, authenticatePage } from "../../src/server/middleware/authenticate.js";
import { csrfProtection } from "../../src/server/middleware/csrf.js";
import { createRateLimiter } from "../../src/server/middleware/rateLimit.js";
import { validateStaticUserFilter } from "../../src/server/auth/ad/filter.js";
import { sanitizeNextUrl } from "../../src/web/routes/auth.js";
import { refreshUserSession, logoutSessionByRefreshToken } from "../../src/server/services/authService.js";
import { upsertUserFromDirectory } from "../../src/server/repositories/identityRepo.js";

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.ORACLE_USER = "DZAPP";
  process.env.ORACLE_PASSWORD = "secret";
  process.env.SESSION_SECRET = "a".repeat(64);
  process.env.DOWNLOAD_TOKEN_SECRET = "b".repeat(64);
});

afterEach(() => {
  clearAllSessionCache();
});

describe("Phase 1 Audit Remediation — Sessions, CSRF, LDAPS & Rate Limits", () => {
  it("validates JWT claim structure and rejects malformed signed claims", () => {
    const malformed = jwt.sign({ sub: "u1", sid: "s1", ep: 1, sam: "jdoe" }, "a".repeat(64), {
      algorithm: "HS256",
      issuer: "datazen",
      audience: "datazen-web",
    });
    expect(verifyAccessToken(malformed)).toBeNull();
  });

  it("enforces session revocation and permission epoch checks in authenticateApi/Page", async () => {
    const app = express();
    app.use(cookieParser());
    app.get("/api/test", authenticateApi, (req, res) => res.json({ perms: req.auth?.permissions }));
    app.get("/page/test", authenticatePage, (_req, res) => res.send("ok"));
    app.use((err: { statusCode?: number; code?: string }, _req: Request, res: Response, _next: express.NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    });

    const sid = "55555555-5555-4555-8555-555555555555";
    const token = signAccessToken({
      sub: "11111111-1111-4111-8111-111111111111",
      sid,
      ep: 1,
      sam: "jdoe",
      name: "Jane Doe",
      perm: ["report.run", "admin.surface"],
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // Revoked session is rejected even with unexpired JWT
      setCachedSession(sid, {
        appEnabled: true,
        directoryDisabled: false,
        revoked: true,
        expiresAtMs: Date.now() + 60_000,
        permissionEpoch: 1,
        permissions: ["report.run"],
      });
      const revokedRes = await fetch(`${base}/api/test`, {
        headers: { Cookie: `${COOKIE_AT}=${token}` },
      });
      expect(revokedRes.status).toBe(401);

      // Stale epoch is rejected on both API and Page routes
      setCachedSession(sid, {
        appEnabled: true,
        directoryDisabled: false,
        revoked: false,
        expiresAtMs: Date.now() + 60_000,
        permissionEpoch: 2,
        permissions: ["report.run"],
      });
      const staleApiRes = await fetch(`${base}/api/test`, {
        headers: { Cookie: `${COOKIE_AT}=${token}` },
      });
      expect(staleApiRes.status).toBe(401);
      const stalePageRes = await fetch(`${base}/page/test`, {
        headers: { Cookie: `${COOKIE_AT}=${token}` },
        redirect: "manual",
      });
      expect(stalePageRes.status).toBe(302);
      expect(stalePageRes.headers.get("location")).toContain("/login?reason=session_expired");

      // Active epoch uses server-side session permissions (not stale token perm array)
      setCachedSession(sid, {
        appEnabled: true,
        directoryDisabled: false,
        revoked: false,
        expiresAtMs: Date.now() + 60_000,
        permissionEpoch: 1,
        permissions: ["report.run"],
      });
      const activeRes = await fetch(`${base}/api/test`, {
        headers: { Cookie: `${COOKIE_AT}=${token}` },
      });
      expect(activeRes.status).toBe(200);
      const body = (await activeRes.json()) as { perms: string[] };
      expect(body.perms).toEqual(["report.run"]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("handles atomic refresh-token race revocation and re-resolves permissions", async () => {
    const userIdRaw = Buffer.alloc(16, 2);
    const sessIdRaw = Buffer.alloc(16, 3);
    const conn = {
      execute: vi.fn(async (sql: string) => {
        if (sql.includes("FROM DZ_USER_SESSIONS s")) {
          return {
            rows: [
              {
                SESSION_ID: sessIdRaw,
                USER_ID: userIdRaw,
                ROTATED_FROM: null,
                REVOKED_AT: null,
                EXPIRES_AT: new Date(Date.now() + 60_000),
                ABSOLUTE_EXPIRES_AT: new Date(Date.now() + 3600_000),
                PERMISSION_EPOCH: 2,
                USER_PERMISSION_EPOCH: 2,
                AD_GROUPS_JSON: JSON.stringify(["S-1-5-21-100"]),
                PERMISSIONS_JSON: JSON.stringify(["old.perm"]),
                APP_ENABLED: "Y",
                DIRECTORY_DISABLED: "N",
                SAM_ACCOUNT_NAME: "jdoe",
                DISPLAY_NAME: "Jane Doe",
              },
            ],
          };
        }
        if (sql.includes("FROM DZ_AD_GROUP_ROLE_MAPPINGS")) {
          return { rows: [{ ROLE_CODE: "USER", PERMISSION_CODE: "report.run" }] };
        }
        if (sql.includes("FROM DZ_USER_ROLE_OVERRIDES")) {
          return { rows: [] };
        }
        // Simulate lost race on conditional UPDATE
        if (sql.includes("SET ROTATED_FROM")) {
          return { rowsAffected: 0 };
        }
        return { rows: [], rowsAffected: 1 };
      }),
      commit: vi.fn(async () => undefined),
    };

    await expect(
      refreshUserSession(conn as never, "refresh-token-value", { ipAddress: "127.0.0.1" })
    ).rejects.toMatchObject({ code: "AUTH_SESSION_REVOKED", statusCode: 401 });
    expect(conn.execute).toHaveBeenCalledWith(
      expect.stringContaining("REVOKED_REASON = :1"),
      ["SESSION_REUSE_DETECTED", userIdRaw]
    );
  });

  it("revokes session via refresh token on logout even without an access token", async () => {
    const sessIdRaw = Buffer.alloc(16, 4);
    const userIdRaw = Buffer.alloc(16, 5);
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes("FROM DZ_USER_SESSIONS s")) {
        return {
          rows: [
            {
              SESSION_ID: sessIdRaw,
              USER_ID: userIdRaw,
              ROTATED_FROM: null,
              REVOKED_AT: null,
              EXPIRES_AT: new Date(Date.now() + 60_000),
              ABSOLUTE_EXPIRES_AT: new Date(Date.now() + 60_000),
              PERMISSION_EPOCH: 1,
              AD_GROUPS_JSON: "[]",
              PERMISSIONS_JSON: "[]",
              APP_ENABLED: "Y",
              DIRECTORY_DISABLED: "N",
              SAM_ACCOUNT_NAME: "jdoe",
              DISPLAY_NAME: "Jane",
            },
          ],
        };
      }
      return { rowsAffected: 1 };
    });
    const commit = vi.fn(async () => undefined);
    await logoutSessionByRefreshToken({ execute, commit } as never, "rt-secret");
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("SET REVOKED_AT = SYSTIMESTAMP"),
      expect.arrayContaining(["LOGOUT"])
    );
    expect(commit).toHaveBeenCalled();
  });

  it("blocks multibyte CSRF crashes, tossed session CSRF cookies, null-origin login, and tab open redirects", () => {
    const next = vi.fn();

    // Multibyte token must throw clean 403 CSRF_REJECTED instead of timingSafeEqual RangeError
    expect(() =>
      csrfProtection(
        {
          method: "POST",
          path: "/reports/1/execute",
          cookies: { [COOKIE_CSRF]: "abc" },
          headers: { "x-dz-csrf": "ééé" },
        } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/CSRF/);

    // Tossed unsigned CSRF cookie is rejected when session JWT is present
    const validJwt = signAccessToken({
      sub: "u1",
      sid: "sess-123",
      ep: 1,
      sam: "jdoe",
      name: "Jane",
      perm: ["report.run"],
    });
    expect(() =>
      csrfProtection(
        {
          method: "POST",
          path: "/reports/1/execute",
          cookies: { [COOKIE_AT]: validJwt, [COOKIE_CSRF]: "unsigned-tossed" },
          headers: { "x-dz-csrf": "unsigned-tossed" },
        } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/not bound to session/i);

    // Properly session-bound HMAC CSRF token passes
    const boundCsrf = createSessionCsrfToken("sess-123");
    csrfProtection(
      {
        method: "POST",
        path: "/reports/1/execute",
        cookies: { [COOKIE_AT]: validJwt, [COOKIE_CSRF]: boundCsrf },
        headers: { "x-dz-csrf": boundCsrf },
      } as unknown as Request,
      {} as Response,
      next
    );
    expect(next).toHaveBeenCalledTimes(1);

    // Login CSRF: Origin: null and empty Origin+Referer without pre-login token must be rejected
    expect(() =>
      csrfProtection(
        {
          method: "POST",
          path: "/auth/login",
          protocol: "http",
          get: () => "localhost:3000",
          headers: { origin: "null" },
          cookies: {},
          body: {},
        } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/Null origin/i);

    expect(() =>
      csrfProtection(
        {
          method: "POST",
          path: "/auth/login",
          protocol: "http",
          get: () => "localhost:3000",
          headers: {},
          cookies: {},
          body: {},
        } as unknown as Request,
        {} as Response,
        next
      )
    ).toThrow(/Missing origin/i);

    // Valid pre-login CSRF cookie + _csrf passes when Origin/Referer are stripped
    const loginToken = createPreLoginCsrfToken();
    csrfProtection(
      {
        method: "POST",
        path: "/auth/login",
        protocol: "http",
        get: () => "localhost:3000",
        headers: {},
        cookies: { [COOKIE_LOGIN_CSRF]: loginToken },
        body: { _csrf: loginToken },
      } as unknown as Request,
      {} as Response,
      next
    );
    expect(next).toHaveBeenCalledTimes(2);

    // Control-char open-redirect bypass rejected
    expect(sanitizeNextUrl("/\t/evil.com")).toBe("/");
    expect(sanitizeNextUrl("/reports\n")).toBe("/");
  });

  it("blocks sAMAccountName takeover when AD_OBJECT_GUID mismatches non-pending row", async () => {
    const conn = {
      execute: vi.fn(async () => ({
        rows: [
          {
            USER_ID: Buffer.alloc(16, 9),
            APP_ENABLED: "Y",
            AD_OBJECT_GUID: "old-guid-1",
            AD_OBJECT_SID: "S-1-5-21-999",
            PERMISSION_EPOCH: 1,
          },
        ],
      })),
    };
    await expect(
      upsertUserFromDirectory(conn as never, {
        objectGuid: "new-guid-2",
        objectSid: "S-1-5-21-888",
        dn: "CN=Attacker,DC=corp,DC=local",
        samAccountName: "jdoe",
        userPrincipalName: "jdoe@corp.local",
        displayName: "Attacker",
        email: null,
        department: null,
        title: null,
        groupSids: [],
      })
    ).rejects.toMatchObject({ code: "AUTH_IDENTITY_CONFLICT" });
  });

  it("validates static LDAP filter balance, rate-limiter memory bounds, and production env rules", () => {
    expect(() => validateStaticUserFilter("(objectClass=user)|(|(objectClass=*))")).toThrow(/outside parentheses/i);
    expect(() => validateStaticUserFilter("(objectClass=user))(|(a=b)")).toThrow(/unbalanced/i);
    expect(validateStaticUserFilter("(objectClass=user)(objectCategory=person)")).toBe(
      "(objectClass=user)(objectCategory=person)"
    );

    const limiter = createRateLimiter(2, 60_000);
    for (let i = 0; i < 10_000; i++) {
      expect(limiter.check(`ip-${i}`).allowed).toBe(true);
    }
    // Fail closed once bucket capacity is saturated by distinct keys (prevents FIFO eviction bypass)
    expect(limiter.check("ip-overflow").allowed).toBe(false);

    const baseProd: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
      APP_BASE_URL: "https://datazen.corp.local",
      CORS_ORIGINS: "https://datazen.corp.local",
      TRUST_PROXY: "1",
      ORACLE_USER: "DZAPP",
      ORACLE_PASSWORD: "strong_password_123",
      SESSION_SECRET: "0123456789abcdef".repeat(4),
      DOWNLOAD_TOKEN_SECRET: "fedcba9876543210".repeat(4),
      LDAP_ENABLED: "false",
    };
    expect(validateEnv(baseProd).ok).toBe(true);
    expect(validateEnv({ ...baseProd, TRUST_PROXY: "true" }).ok).toBe(false);
    expect(validateEnv({ ...baseProd, APP_BASE_URL: "http://datazen.corp.local" }).ok).toBe(false);
    expect(validateEnv({ ...baseProd, CORS_ORIGINS: "https://a.com,*" }).ok).toBe(false);
    expect(
      validateEnv({
        ...baseProd,
        LDAP_ENABLED: "true",
        LDAP_URL: "ldaps://dc01:636,ldap://dc02:389",
        LDAP_BIND_DN: "CN=svc,DC=corp,DC=local",
        LDAP_BIND_PASSWORD: "secret",
        LDAP_USER_SEARCH_BASE: "DC=corp,DC=local",
        AD_TLS_CA_PATH: "./package.json",
      }).ok
    ).toBe(false);
  });
});
