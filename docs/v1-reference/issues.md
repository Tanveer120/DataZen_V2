# DataZen Production Readiness & Security Audit Report

This document provides a comprehensive security and operational audit of the **DataZen** reporting platform for production deployment. Every identified vulnerability and production issue is cataloged below with its severity, affected files, technical explanation, and step-by-step remediation guide with code fixes.

---

## Table of Contents
1. [Executive Summary & Readiness Scorecard](#executive-summary--readiness-scorecard)
2. [Critical Issues (Must Fix Before Build/Deployment)](#critical-issues)
   - [SEC-01: TypeScript Compilation Errors Break Production Build](#sec-01-typescript-compilation-errors-break-production-build)
   - [SEC-02: Missing Production Static File Serving in Express Backend](#sec-02-missing-production-static-file-serving-in-express-backend)
   - [SEC-03: Potential SQL Injection in Visual Query Builder Joins & Dead Validation Code](#sec-03-potential-sql-injection-in-visual-query-builder-joins--dead-validation-code)
   - [SEC-04: Broken Object & Property Level Authorization in Report Execution & Export](#sec-04-broken-object--property-level-authorization-in-report-execution--export)
3. [High Severity Issues](#high-severity-issues)
   - [SEC-05: JWT Access Tokens Accepted via URL Query Parameters](#sec-05-jwt-access-tokens-accepted-via-url-query-parameters)
   - [SEC-06: Insecure Storage of Authentication & Refresh Tokens in `localStorage`](#sec-06-insecure-storage-of-authentication--refresh-tokens-in-localstorage)
   - [SEC-07: Missing Rate Limiting on Authentication & Global Endpoints](#sec-07-missing-rate-limiting-on-authentication--global-endpoints)
   - [SEC-08: Committed Secrets, Live Tokens, and Sensitive Files in Repository](#sec-08-committed-secrets-live-tokens-and-sensitive-files-in-repository)
   - [SEC-09: Unsafe Process Termination via `/api/admin/restart`](#sec-09-unsafe-process-termination-via-apiadminrestart)
   - [SEC-10: Information Disclosure via Uncaught Error Responses](#sec-10-information-disclosure-via-uncaught-error-responses)
   - [SEC-11: Out-of-Memory (OOM) Crash Risk from Unbounded In-Memory Export Buffering](#sec-11-out-of-memory-oom-crash-risk-from-unbounded-in-memory-export-buffering)
   - [SEC-12: Single-Process In-Memory State Breaks Multi-Instance / Clustered Deployments](#sec-12-single-process-in-memory-state-breaks-multi-instance--clustered-deployments)
4. [Medium Severity Issues](#medium-severity-issues)
   - [SEC-13: Refresh Token Rotation Lacks Compromise / Re-Use Detection](#sec-13-refresh-token-rotation-lacks-compromise--re-use-detection)
   - [SEC-14: Production Startup Scripts Rely on Development Tools (`tsx`, Vite dev server)](#sec-14-production-startup-scripts-rely-on-development-tools-tsx-vite-dev-server)
   - [SEC-15: Vulnerabilities in Third-Party Dependencies (`axios`, `vite`, `vitest`, `zod`)](#sec-15-vulnerabilities-in-third-party-dependencies-axios-vite-vitest-zod)
   - [SEC-16: Missing Explicit Content Security Policy (CSP) for External Resources](#sec-16-missing-explicit-content-security-policy-csp-for-external-resources)
   - [SEC-17: Sensitive Query Parameters & Database Details Logged to `console.log`](#sec-17-sensitive-query-parameters--database-details-logged-to-consolelog)
   - [SEC-18: Password Policy Discrepancy & Lack of Complexity Validation](#sec-18-password-policy-discrepancy--lack-of-complexity-validation)
5. [Low Severity & Quality Issues](#low-severity--quality-issues)
   - [SEC-19: Unit Test Suite Failures (19 Tests Failing)](#sec-19-unit-test-suite-failures-19-tests-failing)
   - [SEC-20: Missing ESLint Package Despite Package Script Definition](#sec-20-missing-eslint-package-despite-package-script-definition)
   - [SEC-21: Inefficient Session Initialization on Every Database Connection](#sec-21-inefficient-session-initialization-on-every-database-connection)
6. [Production Deployment Checklist](#production-deployment-checklist)

---

## Executive Summary & Readiness Scorecard

| Category | Status | Issues Found |
| :--- | :---: | :--- |
| **Build & Compilation** | ❌ FAILED | TypeScript errors block `npm run build` |
| **Authentication & Session** | ⚠️ HIGH RISK | Tokens in localStorage, tokens in query params, no brute-force rate limit |
| **Authorization (RBAC/BOLA)** | ⚠️ HIGH RISK | Execution/Export endpoints bypass fine-grained report grants & column restrictions |
| **Injection & Query Compiler** | ⚠️ HIGH RISK | Unquoted join conditions in visual builder; unused validator functions |
| **Stability & Scaling** | ⚠️ HIGH RISK | In-memory buffering (OOM), in-memory single-node state, unhandled process restart |
| **Secrets & Supply Chain** | ⚠️ HIGH RISK | Live admin JWT and DB passwords in files; 27 npm audit vulnerabilities |

---

## Critical Issues

### SEC-01: TypeScript Compilation Errors Break Production Build
- **Severity**: Critical
- **Category**: Build & Compilation
- **Affected Files**:
  - `apps/web/src/components/AppLayout.tsx` (Line 16)
  - `apps/web/src/features/reports/BuilderSelectPage.tsx` (Line 12)
- **Description**:
  Running `npm run build` or `npm run typecheck` fails immediately with exit code 1:
  1. `AppLayout.tsx:16:3`: `'Clock' is declared but its value is never read` (TS6133 due to `noUnusedLocals: true`).
  2. `BuilderSelectPage.tsx:12:9`: Property `description` does not exist on `PageHeaderProps`. `PageHeader.tsx` only defines `{ title: string; subtitle?: string; actions?: React.ReactNode }`.
- **Impact**: The application cannot be compiled for production (`npm run build` exits with error).
- **How to Fix**:
  1. In `apps/web/src/components/AppLayout.tsx`, remove the unused `Clock` import:
     ```diff
     -  Clock,
        PenTool
      } from "lucide-react";
     ```
  2. In `apps/web/src/features/reports/BuilderSelectPage.tsx`, change `description` to `subtitle`:
     ```diff
        <PageHeader
          title="Choose Report Builder"
     -    description="Select how you want to build your new report. You can use the intuitive visual interface or write custom SQL."
     +    subtitle="Select how you want to build your new report. You can use the intuitive visual interface or write custom SQL."
        />
     ```

---

### SEC-02: Missing Production Static File Serving in Express Backend
- **Severity**: Critical
- **Category**: Production Architecture
- **Affected Files**:
  - `apps/api/src/app.ts` (Lines 25-78)
  - `apps/api/src/config/env.ts` (Lines 17-18)
- **Description**:
  `env.ts` defines `SERVE_STATIC: z.coerce.boolean().default(false)` and `STATIC_DIR: z.string().default("../web/dist")`. However, in `apps/api/src/app.ts`, **no static middleware is mounted**. When starting the production API server (`node dist/server.js`), requests to `/`, `/dashboard`, or any frontend asset hit `notFoundHandler` returning a 404 JSON error. The compiled web UI is never served.
- **Impact**: In a standalone deployment, the web application is unreachable.
- **How to Fix**:
  Add `express.static` and SPA history fallback middleware to `apps/api/src/app.ts` right before `notFoundHandler`:
  ```typescript
  import path from "node:path";
  import fs from "node:fs";

  // Inside createApp(), after API routes and before notFoundHandler:
  if (env.SERVE_STATIC) {
    const staticPath = path.resolve(env.STATIC_DIR);
    if (fs.existsSync(staticPath)) {
      app.use(express.static(staticPath));
      app.get("*", (req, res, next) => {
        // Do not intercept API or health endpoints
        if (req.path.startsWith("/api") || req.path === "/health" || req.path === "/ready") {
          return next();
        }
        res.sendFile(path.join(staticPath, "index.html"));
      });
    }
  }
  ```

---

### SEC-03: Potential SQL Injection in Visual Query Builder Joins & Dead Validation Code
- **Severity**: Critical
- **Category**: SQL Injection / Input Validation
- **Affected Files**:
  - `apps/api/src/domain/visual/queryBuilder.ts` (Lines 77-80)
  - `apps/api/src/domain/visual/schema.ts` (Lines 35-40, 48)
  - `apps/api/src/domain/sql/trustedExpression.ts`
  - `apps/api/src/services/sqlReportService.ts` (Lines 240-256)
- **Description**:
  1. In `queryBuilder.ts`:
     ```typescript
     const onClause = join.on
       .map((c) => `${c.left} = ${c.right}`)
       .join(" AND ");
     ```
     `c.left` and `c.right` are formatted directly into SQL text without identifier quotation or validation. In `schema.ts`, `JoinConditionSchema` only restricts them to strings between 1 and 260 characters (`z.string().min(1).max(260)`). A malicious payload in `join.on[0].right` can break out of the ON clause.
  2. The function `validateTrustedExpression()` was designed to reject DML, DDL, and subqueries, but **is never called anywhere** in `sqlReportService.ts` when saving filter fields, parameters, or visual definitions.
- **Impact**: Any user with `report.create` permissions can execute arbitrary SQL constructs against the Oracle database.
- **How to Fix**:
  1. Validate and quote both sides of join conditions in `apps/api/src/domain/visual/queryBuilder.ts`:
     ```typescript
     import { quoteIdentifier, isValidIdentifier } from "../compiler/identifiers.js";

     function formatQualifiedColumn(ref: string): string {
       const parts = ref.split(".");
       if (parts.length !== 2 || !isValidIdentifier(parts[0]) || !isValidIdentifier(parts[1])) {
         throw new Error(`Invalid table column reference in join condition: ${ref}`);
       }
       return `${quoteIdentifier(parts[0])}.${quoteIdentifier(parts[1])}`;
     }

     const onClause = join.on
       .map((c) => `${formatQualifiedColumn(c.left)} = ${formatQualifiedColumn(c.right)}`)
       .join(" AND ");
     ```
  2. Enforce `validateTrustedExpression` before persisting filter field expressions in `apps/api/src/services/sqlReportService.ts`:
     ```typescript
     import { validateTrustedExpression } from "../domain/sql/trustedExpression.js";
     import { validationError } from "../domain/errors/AppError.js";

     for (const f of input.filterFields) {
       const valResult = validateTrustedExpression(f.expression);
       if (!valResult.valid) {
         throw validationError(`Invalid filter expression for field "${f.fieldKey}": ${valResult.errors.join(", ")}`);
       }
     }
     ```

---

### SEC-04: Broken Object & Property Level Authorization in Report Execution & Export
- **Severity**: Critical
- **Category**: Broken Access Control (OWASP Top 10 A01)
- **Affected Files**:
  - `apps/api/src/routes/reports.ts` (Lines 160-191, 207-245)
  - `apps/api/src/services/executionService.ts` (Lines 113-250, 584-587)
  - `apps/api/src/services/exportService.ts` (Lines 75-130)
  - `apps/api/src/routes/reportPermissions.ts` (Lines 11, 106-124)
- **Description**:
  1. The database defines granular permissions in `REPORT_PERMISSIONS` (`canRun`, `canExport`, `canEdit`) and `REPORT_COLUMN_RESTRICTIONS` (`isHidden`).
  2. However, the execution (`/:reportId/execute`) and export (`/:reportId/export`) routes only check the broad global role permission `authorize("report.run")`. Neither `executionService.executeReport` nor `exportService.exportReport` checks whether the user has been granted access to that specific report ID!
  3. In `executionService.executeReport`, `selectedColumns` from the request body are compiled directly into the query projection without checking `REPORT_COLUMN_RESTRICTIONS` or `c.isSensitive`. An unprivileged user can request restricted or sensitive columns (e.g. salary, SSN) simply by passing the column alias in `selectedColumns: ["SALARY"]`.
  4. In `reportPermissions.ts`, `/effective/:reportId` is blocked by router-level `authorize("report.permission.manage")`, preventing ordinary users from checking their own grants.
- **Impact**: Any user with `report.run` can access any report and extract all columns, completely bypassing the fine-grained RBAC and column restriction policies.
- **How to Fix**:
  1. In `executionService.executeReport` and `exportService.exportReport`, verify report grants:
     ```typescript
     import * as reportPermissionRepo from "../repositories/reportPermissionRepo.js";
     import * as roleRepo from "../repositories/roleRepo.js";
     import { forbiddenError } from "../domain/errors/AppError.js";

     const userRoles = await roleRepo.getUserRoles(conn, userId);
     const roleIds = userRoles.map((r) => r.roleId);
     const grants = await reportPermissionRepo.getEffectiveGrantsForUser(conn, reportId, userId, roleIds);

     if (!grants.canRun) {
       throw forbiddenError("You do not have permission to execute this report");
     }
     ```
  2. Filter `columns` against `REPORT_COLUMN_RESTRICTIONS` before passing them to the compiler:
     ```typescript
     const columnRestrictions = await reportPermissionRepo.listColumnRestrictions(conn, reportId);
     const restrictedKeys = new Set(
       columnRestrictions
         .filter((r) => (r.granteeType === "USER" && r.granteeId === userId) || (r.granteeType === "ROLE" && roleIds.includes(r.granteeId)))
         .filter((r) => r.isHidden)
         .map((r) => r.columnKey.toUpperCase())
     );

     const allowedColumns = columns.filter((c) => {
       if (restrictedKeys.has(c.columnKey.toUpperCase())) return false;
       if (c.isSensitive && !userPermissions.includes("execution.view.all")) return false;
       return true;
     });
     ```
  3. In `apps/api/src/routes/reportPermissions.ts`, move `/effective/:reportId` above the `authorize("report.permission.manage")` middleware:
     ```typescript
     const router = Router({ mergeParams: true });
     router.use(authenticate);

     // Anyone authenticated can inspect their own effective grants
     router.get("/effective/:reportId", asyncHandler(async (req, res) => { ... }));

     // Only managers can edit or view overall permission assignments
     router.use(authorize("report.permission.manage"));
     ```

---

## High Severity Issues

### SEC-05: JWT Access Tokens Accepted via URL Query Parameters
- **Severity**: High
- **Category**: Identification & Authentication Failures (CWE-598)
- **Affected Files**: `apps/api/src/middleware/auth.ts` (Lines 19-21)
- **Description**:
  ```typescript
  } else if (req.query.token && typeof req.query.token === "string") {
    token = req.query.token;
  }
  ```
  Allowing bearer authentication tokens in URL query strings causes tokens to be recorded in web server access logs, reverse proxy logs (Nginx/Cloudflare/AWS), browser history, and HTTP `Referer` headers.
- **Impact**: Leakage of administrative or user JWT tokens to third-party logs and proxies.
- **How to Fix**:
  Only allow authentication via the standard `Authorization: Bearer <token>` header:
  ```typescript
  export function authenticate(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: { code: "AUTH_REQUIRED", message: "Missing or invalid authorization header" } });
      return;
    }
    const token = authHeader.slice(7);
    // verify token...
  }
  ```

---

### SEC-06: Insecure Storage of Authentication & Refresh Tokens in `localStorage`
- **Severity**: High
- **Category**: Sensitive Data Storage (CWE-922)
- **Affected Files**:
  - `apps/web/src/stores/useAuthStore.ts` (Lines 40-114)
  - `apps/web/src/lib/api.ts` (Lines 24-46)
  - `apps/api/src/routes/auth.ts` (Lines 43-54, 75-86)
- **Description**:
  `useAuthStore` stores both the JWT `accessToken` and the high-privilege `refreshToken` in browser `localStorage` (`datazen-auth`). Any script injected via an XSS flaw, third-party dependency, or malicious browser extension can immediately exfiltrate the `refreshToken` and gain indefinite access to the account.
- **Impact**: Permanent session compromise in the event of any client-side injection.
- **How to Fix**:
  1. Transmit the `refreshToken` exclusively via an `httpOnly`, `Secure`, `SameSite=Strict` cookie from the backend:
     ```typescript
     // In apps/api/src/routes/auth.ts:
     res.cookie("refreshToken", result.refreshToken, {
       httpOnly: true,
       secure: env.NODE_ENV === "production",
       sameSite: "strict",
       path: "/api/auth",
       maxAge: env.REFRESH_ABSOLUTE_TTL_SEC * 1000,
     });
     res.json({
       userId: result.userId,
       username: result.username,
       permissions: result.permissions,
       accessToken: result.accessToken,
       expiresIn: result.expiresIn,
     });
     ```
  2. Update `apps/web/src/stores/useAuthStore.ts` to keep the `accessToken` in memory and let the browser handle the cookie automatically on `/api/auth/refresh`.

---

### SEC-07: Missing Rate Limiting on Authentication & Global Endpoints
- **Severity**: High
- **Category**: Broken Authentication / Denial of Service
- **Affected Files**:
  - `apps/api/src/routes/auth.ts` (Lines 21-58)
  - `apps/api/src/app.ts` (Lines 25-78)
  - `apps/api/src/config/env.ts` (Lines 70-75)
- **Description**:
  `env.ts` configures `RATE_LIMIT_LOGIN_PER_5MIN: 20` and `RATE_LIMIT_GLOBAL_PER_MIN: 600`, but **neither rate limiter is applied in `routes/auth.ts` or `app.ts`**. An attacker can flood `/api/auth/login` with thousands of password guesses per second or flood the API without throttling.
- **Impact**: Credential stuffing attacks, password brute-forcing, and connection pool exhaustion.
- **How to Fix**:
  1. Create a middleware using `createRateLimiter` and attach it to `/api/auth/login`:
     ```typescript
     // In apps/api/src/routes/auth.ts:
     import { createRateLimiter } from "../utils/rateLimit.js";
     import { env } from "../config/env.js";

     const loginRateLimiter = createRateLimiter(env.RATE_LIMIT_LOGIN_PER_5MIN, 5 * 60 * 1000);

     router.post("/login", (req, res, next) => {
       const clientKey = `${req.ip}_${req.body?.username ?? ""}`;
       const rl = loginRateLimiter.check(clientKey);
       if (!rl.allowed) {
         res.status(429).json({
           error: { code: "RATE_LIMITED", message: "Too many login attempts. Please try again later." }
         });
         return;
       }
       next();
     }, asyncHandler(async (req, res) => { ... }));
     ```
  2. Apply a global IP rate limiter in `apps/api/src/app.ts`:
     ```typescript
     const globalRateLimiter = createRateLimiter(env.RATE_LIMIT_GLOBAL_PER_MIN, 60_000);
     app.use((req, res, next) => {
       const rl = globalRateLimiter.check(req.ip ?? "unknown");
       if (!rl.allowed) {
         res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests" } });
         return;
       }
       next();
     });
     ```

---

### SEC-08: Committed Secrets, Live Tokens, and Sensitive Files in Repository
- **Severity**: High
- **Category**: Secrets Management
- **Affected Files**:
  - `token.txt` (Active Administrator JWT token with full SYS_ADMIN permissions)
  - `tmp_debug.js` (Contains Oracle credentials: `user:'RPTAPP',password:'tiger'`)
  - `scripts/bootstrap-admin.ts` (Hardcoded fallback passwords `Admin@12345678` and `tiger`)
  - `start.bat` & `start.ps1` (Echoes administrator credentials in plain text)
  - `.gitignore` (Omits `token_new.txt`, `sql_statement.txt`, `audit_files/`, and test dump files)
- **Description**:
  1. `token.txt` contains a live admin JWT token in plain text in the root folder.
  2. `tmp_debug.js` contains hardcoded database credentials.
  3. `audit_files/` contains generated spreadsheets with customer data.
- **Impact**: Full compromise of the application and database if the workspace is pushed to a Git remote.
- **How to Fix**:
  1. Delete `token.txt`, `token_new.txt`, and `tmp_*.js` from the repository:
     ```powershell
     Remove-Item -Path "token.txt", "token_new.txt", "tmp_*.js", "api_err.log", "api_out.log" -Force
     ```
  2. Update `.gitignore` to prevent future leaks:
     ```gitignore
     token*.txt
     audit_files/
     *.xlsx
     *.log
     sql_statement.txt
     tmp_*
     ```
  3. Remove hardcoded default passwords from `scripts/bootstrap-admin.ts` and require environment variables in production:
     ```typescript
     if (!process.env.ADMIN_PASSWORD) {
       throw new Error("ADMIN_PASSWORD environment variable is required to bootstrap admin user.");
     }
     ```

---

### SEC-09: Unsafe Process Termination via `/api/admin/restart`
- **Severity**: High
- **Category**: Availability / Denial of Service
- **Affected Files**:
  - `apps/api/src/routes/admin.ts` (Lines 168-180)
  - `apps/web/src/components/RestartServerButton.tsx`
- **Description**:
  `routes/admin.ts` implements a restart route:
  ```typescript
  router.post("/restart", asyncHandler(async (_req, res) => {
    res.json({ message: "Server is restarting..." });
    setTimeout(() => {
      process.exit(0);
    }, 600);
  }));
  ```
  In production, if Node is running directly without a supervisor (like PM2 or Docker restart policies), calling this route **permanently kills the server process**. Furthermore, `process.exit(0)` bypasses the connection drain and pool closure routines in `server.ts`.
- **Impact**: Permanent denial of service triggered by clicking "Restart Server" in the UI.
- **How to Fix**:
  1. If running under PM2, use `process.kill(process.pid, 'SIGUSR2')` or trigger a reload signal rather than `process.exit(0)`.
  2. In `routes/admin.ts`, disable the endpoint in production unless a valid process manager is verified:
     ```typescript
     router.post("/restart", asyncHandler(async (_req, res) => {
       if (env.NODE_ENV === "production" && !process.env.PM2_HOME && !process.env.DOCKER_CONTAINER) {
         res.status(400).json({ error: { code: "UNSUPPORTED", message: "Server restart is only supported under a process manager" } });
         return;
       }
       res.json({ message: "Server restart initiated..." });
       process.emit("SIGTERM");
     }));
     ```

---

### SEC-10: Information Disclosure via Uncaught Error Responses
- **Severity**: High
- **Category**: Information Disclosure (CWE-209)
- **Affected Files**: `apps/api/src/oracle/errorMapper.ts` (Lines 110-117)
- **Description**:
  For unmapped errors, `mapOracleError` returns:
  ```typescript
  const detail = e.message || "Unknown error";
  return {
    category: ErrorCategory.ORACLE_EXECUTION,
    code: ErrorCode.ORACLE_QUERY_FAILED,
    message: detail.length > 200 ? detail.substring(0, 200) : detail,
    oraCode: e.errorNum,
  };
  ```
  If an uncaught error contains file paths, SQL fragments, connection strings, or system error messages, it is returned directly in the HTTP 500 response.
- **Impact**: Attackers can probe database schema details, file paths, and internal error states.
- **How to Fix**:
  In `apps/api/src/oracle/errorMapper.ts`, hide internal error messages when in production:
  ```typescript
  const isProd = process.env.NODE_ENV === "production";
  return {
    category: ErrorCategory.ORACLE_EXECUTION,
    code: ErrorCode.ORACLE_QUERY_FAILED,
    message: isProd ? "An error occurred while executing the query" : (e.message || "Unknown error"),
    oraCode: e.errorNum,
  };
  ```

---

### SEC-11: Out-of-Memory (OOM) Crash Risk from Unbounded In-Memory Export Buffering
- **Severity**: High
- **Category**: Denial of Service / Resource Exhaustion
- **Affected Files**: `apps/api/src/services/exportService.ts` (Lines 216-287)
- **Description**:
  When exporting reports, up to 500,000 rows (`MAX_ROWS_EXPORT`) are loaded into a JavaScript array, transformed into ExcelJS cells, and written into a Node.js `Buffer`:
  ```typescript
  const buffer = (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
  ```
  Generating a workbook of 500,000 rows in memory exceeds the Node.js V8 heap limit (typically 1.4GB - 2GB), crashing the Node process with `JavaScript heap out of memory`.
- **Impact**: Fatal server crashes during large data exports.
- **How to Fix**:
  Stream the export directly to disk or the HTTP response using `ExcelJS.stream.xlsx.WorkbookWriter`:
  ```typescript
  import ExcelJS from "exceljs";

  // Use streaming writer for exports > 10,000 rows
  export function createStreamWriter(outputStream: NodeJS.WritableStream) {
    return new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: outputStream,
      useStyles: true,
      useSharedStrings: false,
    });
  }
  ```

---

### SEC-12: Single-Process In-Memory State Breaks Multi-Instance / Clustered Deployments
- **Severity**: High
- **Category**: Architecture & Scalability
- **Affected Files**:
  - `apps/api/src/services/downloadToken.ts` (Line 35)
  - `apps/api/src/utils/rateLimit.ts` (Line 6)
  - `apps/api/src/services/semaphore.ts`
  - `apps/api/src/services/sseService.ts`
- **Description**:
  Download tokens, rate limit counters, user execution semaphores, and Server-Sent Event (SSE) clients are stored in local in-memory JavaScript `Map` and `Set` objects.
  In a production environment running multiple instances (e.g., PM2 cluster mode, Docker containers behind an ALB/Nginx), a download token issued by Instance A will return 401 when requested on Instance B.
- **Impact**: Multi-instance horizontal scaling fails; user downloads and rate limits become erratic.
- **How to Fix**:
  For production clustering:
  1. Store download tokens in a shared store (Redis or an Oracle table `DX_DOWNLOAD_TOKENS`).
  2. Or sign download tokens as self-contained stateless JWTs with short expiry (e.g. 60 seconds):
     ```typescript
     import jwt from "jsonwebtoken";

     export function generateDownloadToken(payload: ExportTokenPayload): string {
       return jwt.sign(payload, env.DOWNLOAD_TOKEN_SECRET, {
         expiresIn: env.DOWNLOAD_TOKEN_TTL_SEC,
       });
     }

     export function consumeDownloadToken(token: string): ExportTokenPayload | null {
       try {
         return jwt.verify(token, env.DOWNLOAD_TOKEN_SECRET) as ExportTokenPayload;
       } catch {
         return null;
       }
     }
     ```

---

## Medium Severity Issues

### SEC-13: Refresh Token Rotation Lacks Compromise / Re-Use Detection
- **Severity**: Medium
- **Category**: Authentication / Session Management (RFC 6819)
- **Affected Files**: `apps/api/src/services/auth/authService.ts` (Lines 200-213)
- **Description**:
  In `refreshTokens()`, if a token presentation matches an already-revoked session (`session.REVOKED_AT`), it simply throws `Error("Session revoked")`.
  Under RFC 6819 Refresh Token Rotation guidelines, if a token that has already been rotated is presented again, it indicates that the token was intercepted and reused. The server should immediately revoke all active sessions for that user.
- **How to Fix**:
  In `apps/api/src/services/auth/authService.ts`:
  ```typescript
  if (session.REVOKED_AT) {
    if (session.REVOKE_REASON === "rotated") {
      // Possible token theft! Invalidate all sessions for this user
      await sessionRepo.revokeAllForUser(conn, session.USER_ID, "token_reuse_detected");
      await conn.commit();
      logger.warn({ userId: session.USER_ID }, "Refresh token reuse detected; all sessions invalidated");
    }
    throw new Error("Session revoked");
  }
  ```

---

### SEC-14: Production Startup Scripts Rely on Development Tools (`tsx`, Vite dev server)
- **Severity**: Medium
- **Category**: Deployment Configuration
- **Affected Files**:
  - `start.bat` & `start.ps1`
  - `api-wrapper.bat`
  - `package.json`
- **Description**:
  The launcher scripts (`start.bat`, `start.ps1`, `api-wrapper.bat`) execute the application using `npx tsx` and `npm run dev` (Vite dev server). In production, TypeScript should be precompiled (`tsc`) and run with standard `node dist/server.js`, and the frontend should be served as pre-built static assets.
- **How to Fix**:
  1. Add a production start script to the root `package.json`:
     ```json
     "start": "node --max-http-header-size=2097152 apps/api/dist/server.js"
     ```
  2. Create a production `ecosystem.config.cjs` for PM2:
     ```javascript
     module.exports = {
       apps: [
         {
           name: "datazen-api",
           script: "apps/api/dist/server.js",
           node_args: "--max-http-header-size=2097152",
           instances: "max",
           exec_mode: "cluster",
           env: {
             NODE_ENV: "production",
             SERVE_STATIC: "true",
             STATIC_DIR: "../web/dist",
           },
         },
       ],
     };
     ```

---

### SEC-15: Vulnerabilities in Third-Party Dependencies (`axios`, `vite`, `vitest`, `zod`)
- **Severity**: Medium
- **Category**: Dependency Security / Supply Chain
- **Affected Files**: `package.json`, `package-lock.json`, `apps/web/package.json`
- **Description**:
  `npm audit` reports 27 vulnerabilities (5 critical, 17 high, 5 moderate):
  - `axios` (1.9.0): GHSA-c29m-xwm3-cm6r (ReDoS), GHSA-x97p-jq2g-jp4f (Prototype Pollution).
  - `vite` (7.3.6): GHSA-587h-7wmj-h5pm (Command execution on Windows via launch-editor).
  - `zod` (3.25.x): GHSA-mrhx-c7xc-m3w5 (Memory exhaustion on oversized collections).
- **How to Fix**:
  Update vulnerable dependencies to their patched releases:
  ```powershell
  npm update axios vite zod
  ```

---

### SEC-16: Missing Explicit Content Security Policy (CSP) for External Resources
- **Severity**: Medium
- **Category**: Defense-in-Depth / XSS Mitigation
- **Affected Files**: `apps/api/src/app.ts` (Line 30), `apps/web/index.html` (Lines 8-12)
- **Description**:
  `apps/web/index.html` loads Google Fonts from `fonts.googleapis.com` and `fonts.gstatic.com`. However, `apps/api/src/app.ts` initializes Helmet with default settings (`app.use(helmet())`). If Helmet's default CSP is enforced, font loading will be blocked.
- **How to Fix**:
  Configure an explicit CSP in `apps/api/src/app.ts`:
  ```typescript
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:"],
          scriptSrc: ["'self'"],
          connectSrc: ["'self'"],
        },
      },
    })
  );
  ```

---

### SEC-17: Sensitive Query Parameters & Database Details Logged to `console.log`
- **Severity**: Medium
- **Category**: Sensitive Data Logging (CWE-532)
- **Affected Files**:
  - `apps/api/src/services/executionService.ts` (Lines 192-244)
  - `apps/api/src/routes/visual.ts` (Lines 45, 50)
- **Description**:
  `executionService.ts` uses unredacted `console.log("[VISUAL PARAM INJECTION] parameters:", JSON.stringify(parameters))` statements. User parameter values (which may include dates of birth, account numbers, names, or financial filters) are printed directly to stdout, bypassing Pino's redaction configuration.
- **How to Fix**:
  Remove all debugging `console.log` statements or replace them with structured Pino `logger.debug()` calls that respect redaction rules.

---

### SEC-18: Password Policy Discrepancy & Lack of Complexity Validation
- **Severity**: Medium
- **Category**: Authentication Security
- **Affected Files**:
  - `apps/api/src/routes/users.ts` (Lines 17, 28)
  - `apps/api/src/config/env.ts` (Line 43)
- **Description**:
  `env.ts` specifies `PASSWORD_MIN_LENGTH: 12`, but `createUserSchema` and `setPasswordSchema` in `routes/users.ts` hardcode `z.string().min(8).max(255)`. Furthermore, there is no regex validation requiring uppercase, lowercase, digit, and special characters.
- **How to Fix**:
  Enforce the environment-configured password length and complexity in `routes/users.ts`:
  ```typescript
  const passwordRule = z
    .string()
    .min(env.PASSWORD_MIN_LENGTH, `Password must be at least ${env.PASSWORD_MIN_LENGTH} characters`)
    .max(255)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one digit")
    .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character");
  ```

---

## Low Severity & Quality Issues

### SEC-19: Unit Test Suite Failures (19 Tests Failing)
- **Severity**: Low
- **Category**: Code Quality / CI/CD
- **Affected Files**:
  - `apps/api/src/domain/compiler/binds.ts` (Line 46)
  - `tests/unit/compiler-operators.test.ts`
  - `tests/unit/compiler-filters.test.ts`
  - `tests/unit/compiler-injection.test.ts`
- **Description**:
  Running `npm run test` reports 19 failing tests:
  1. `binds.ts`: `get size()` returns `this.counter` instead of `Object.keys(this.binds).length`. In `addBetween`, two binds are added while `counter` is only incremented once, causing `expect(binds.size).toBe(2)` to fail.
  2. `operators.test.ts`: Expects LIKE clause without ESCAPE, while the updated implementation adds `ESCAPE '\'`.
- **How to Fix**:
  Update `apps/api/src/domain/compiler/binds.ts`:
  ```typescript
  get size(): number {
    return Object.keys(this.binds).length;
  }
  ```
  And synchronize the test assertions in `tests/unit/` to match the enhanced escaping.

---

### SEC-20: Missing ESLint Package Despite Package Script Definition
- **Severity**: Low
- **Category**: Code Quality
- **Affected Files**: `package.json` (Line 20)
- **Description**:
  Root `package.json` contains `"lint": "eslint . --ext .ts,.tsx"`, but `eslint` is not declared in `devDependencies`. Running `npm run lint` fails with command not found.
- **How to Fix**:
  Install ESLint in root `devDependencies` or remove the unused script:
  ```powershell
  npm install -D -w @datazen/web eslint @typescript-eslint/parser @typescript-eslint/eslint-plugin
  ```

---

### SEC-21: Inefficient Session Initialization on Every Database Connection
- **Severity**: Low
- **Category**: Performance
- **Affected Files**: `apps/api/src/oracle/pool.ts` (Lines 35-47)
- **Description**:
  `getConnection()` executes `initSession` (`ALTER SESSION SET NLS_...` and `ALTER SESSION SET TIME_ZONE`) on every connection checkout. In Oracle connection pools, `sessionCallback` should be used so session settings are only initialized once when the physical connection is created, rather than on every checkout.
- **How to Fix**:
  Configure Oracle `sessionCallback` in `initPool`:
  ```typescript
  pool = await oracledb.createPool({
    // ...
    sessionCallback: (connection, _tag, next) => {
      connection.execute(
        `ALTER SESSION SET NLS_DATE_FORMAT = 'DD-MON-YYYY HH24:MI:SS' TIME_ZONE = '${env.APP_TIMEZONE}'`,
        (err) => next(err)
      );
    },
  });
  ```

---

## Production Deployment Checklist

Before building and deploying DataZen to production, verify each item on this checklist:

- [ ] **Fix TypeScript errors**: Remove unused `Clock` in `AppLayout.tsx` and fix `subtitle` prop in `BuilderSelectPage.tsx`.
- [ ] **Verify production build**: Ensure `npm run build` succeeds cleanly across all workspaces.
- [ ] **Mount static file serving**: Enable `SERVE_STATIC=true` and configure SPA static fallback in `apps/api/src/app.ts`.
- [ ] **Purge secrets from workspace**: Delete `token.txt`, `tmp_*.js`, and all test logs. Add `token*.txt` and `audit_files/` to `.gitignore`.
- [ ] **Rotate production secrets**: Generate cryptographically random 64-character hex strings for `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `DOWNLOAD_TOKEN_SECRET`.
- [ ] **Apply HTTP rate limiting**: Protect `/api/auth/login` and global endpoints against brute force and DoS.
- [ ] **Enforce report-level RBAC**: Verify user grants and column restrictions in `executionService` and `exportService`.
- [ ] **Configure process supervisor**: Deploy using PM2, Docker, or systemd with automatic restart and health checks.
- [ ] **Secure cookies**: Migrate authentication refresh tokens from `localStorage` to `httpOnly` secure cookies.
- [ ] **Configure Reverse Proxy & TLS**: Run DataZen behind Nginx or an Application Load Balancer with TLS termination and `TRUST_PROXY=true`.
