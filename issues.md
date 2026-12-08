# DataZen v2 — Codebase Audit, Issues & Remediation Guide

Generated: 08-12-2026 14:45:00 IST  
Status: **Issues #1–#7, #9, and #10 fixed & verified; #8 documented for multi-node scaling.**

---

## 1. [HIGH / Security] IDOR on Dashboard Card Add & Delete
- **Location**:
  - [dashboards.tsx](file:///D:/DataZen-v2/src/web/routes/dashboards.tsx#L71-L110) (`POST /dashboards/:dashboardId/cards`, `DELETE /dashboards/:dashboardId/cards/:cardId`)
  - [dashboardService.ts](file:///D:/DataZen-v2/src/server/services/dashboardService.ts#L148-L201) (`addCardToDashboard`, `removeCardFromDashboard`)
- **Issue**:
  - Neither `addCardToDashboard` nor `removeCardFromDashboard` verifies that `dashboardId` is owned by `req.auth!.userId`. Any authenticated user with `report.run` can add or delete cards on another user's dashboard by supplying its `dashboardId`.
  - Additionally, `POST /dashboards/:dashboardId/cards` and `GET /dashboards/:dashboardId/cards/:cardId/render` ([dashboards.tsx:112-169](file:///D:/DataZen-v2/src/web/routes/dashboards.tsx#L112-L169)) do not check `allowedVisualizations` on the target report, allowing users to render charts for reports where Admin disabled visualizations.
- **How to Fix**:
  1. Pass `userId` into `addCardToDashboard` and `removeCardFromDashboard` (or call `getDashboardWithCards(conn, dashboardId, req.auth!.userId)` first and verify `dash.ownerUserId === req.auth!.userId`).
  2. In `POST /dashboards/:dashboardId/cards` and `GET /dashboards/:dashboardId/cards/:cardId/render`, fetch `reportRepo.getReportSettings(conn, reportId)` and reject any `vizType !== "TABLE"` not included in `settings.allowedVisualizations` with `403`.

---

## 2. [HIGH / Functional] Execution History (`DZ_REPORT_EXECUTIONS`) Is Never Written
- **Location**:
  - [runnerService.ts](file:///D:/DataZen-v2/src/server/services/runnerService.ts#L220-L304) (`executeUserReport`)
  - [adminOpsService.ts](file:///D:/DataZen-v2/src/server/services/adminOpsService.ts#L40-L102) (`getExecutionStats`, `listAllExecutions`)
  - [templateService.ts](file:///D:/DataZen-v2/src/server/services/templateService.ts#L190-L231) (`listUserExecutions`)
- **Issue**:
  - `/executions` and `/admin/executions` query `DZ_REPORT_EXECUTIONS`, but there are zero `INSERT INTO DZ_REPORT_EXECUTIONS` statements anywhere in `src/`. As a result, Execution History and Admin Execution Stats are always empty.
- **How to Fix**:
  1. Create an `executionRepo.ts` / `recordReportExecution(conn, ...)` helper that inserts a row into `DZ_REPORT_EXECUTIONS` (`EXECUTION_ID`, `REPORT_ID`, `VERSION_ID`, `EXECUTED_BY`, `STATUS`, `ROW_COUNT`, `ELAPSED_MS`, `IS_TRUNCATED`, `ERROR_MESSAGE`, `CREATED_AT`).
  2. Call it in `executeUserReport` (both on success and in `catch` on failure/timeout) and in `prepareAndStreamExport` (`exportService.ts`).

---

## 3. [HIGH / Security] Unauthenticated `/api/health` Exposes Internal Telemetry
- **Location**:
  - [app.tsx](file:///D:/DataZen-v2/src/app.tsx#L88-L114)
- **Issue**:
  - `GET /api/health` is unauthenticated and returns Oracle pool counts (`open`, `inUse`, `available`), `oracle.latencyMs`, Node process memory (`rssMb`, `heapUsedMb`), `uptimeSec`, and `version`. This leaks operational telemetry to unauthenticated callers.
- **How to Fix**:
  - Return only `{ status: oracleStatus === "ok" ? "ok" : "degraded" }` on the unauthenticated `/api/health` endpoint, and restrict detailed pool/memory/latency metrics to authenticated admin routes (`/admin/system`).

---

## 4. [MEDIUM / Security] Inconsistent `isAdmin` Permission Check (`role.manage` vs `admin.surface`)
- **Location**:
  - [runner.ts](file:///D:/DataZen-v2/src/web/routes/runner.ts#L48) (`role.manage`)
  - [exports.tsx](file:///D:/DataZen-v2/src/web/routes/exports.tsx#L77) (`role.manage`)
  - [dashboards.tsx](file:///D:/DataZen-v2/src/web/routes/dashboards.tsx#L47) (`role.manage`)
  - [adminReports.ts](file:///D:/DataZen-v2/src/web/routes/adminReports.ts#L13) (`admin.surface`)
- **Issue**:
  - Some routes define `isAdmin` via `role.manage`, while admin routes and maintenance mode check `admin.surface`. A `REPORT_ADMIN` with `admin.surface` (but not `role.manage`) can edit/publish any report in `/admin/reports` yet is treated as non-admin when running or exporting reports.
- **How to Fix**:
  - Centralize an `isAdminPermissions(perms: string[]): boolean` helper (e.g. `perms.includes("role.manage") || perms.includes("admin.surface")`) in `src/server/middleware/authenticate.ts` and use it consistently across all routes.

---

## 5. [MEDIUM / Security] `POST /reports/:reportId/export` Issues Download Tokens Before Checking `canExport`
- **Location**:
  - [exports.tsx](file:///D:/DataZen-v2/src/web/routes/exports.tsx#L69-L119)
- **Issue**:
  - `POST /reports/:reportId/export` checks `authorize("report.run")` and `allowedExports`, then issues a signed download token. The per-report `canExport` grant is only checked later on `GET /exports/download` inside `prepareAndStreamExport`.
- **How to Fix**:
  - Check `authorizeReportAccess(..., requiredGrant: "canExport")` inside `POST /reports/:reportId/export` before generating the download token so unauthorized users receive an immediate `403` error.

---

## 6. [MEDIUM / Functional] Dashboard `TABLE` Cards Do Not Use `formatCellValue`
- **Location**:
  - [dashboards.tsx](file:///D:/DataZen-v2/src/web/routes/dashboards.tsx#L142)
- **Issue**:
  - `TABLE` cards render cells with `String(r[c.columnKey])` instead of `formatCellValue(r[c.columnKey], c.dataxDataType)`, so `Date` values on dashboard table cards do not format as `DD-MM-YYYY HH:MM:SS` IST.
- **How to Fix**:
  - Import `formatCellValue` from `../../server/domain/dates/dateFormat.js` and replace `String(r[c.columnKey])` with `formatCellValue(r[c.columnKey], c.dataxDataType)`.

---

## 7. [MEDIUM / Reliability] In-Flight Execution Cancellation Is Disconnected
- **Location**:
  - [executionRoutes.ts](file:///D:/DataZen-v2/src/api/executionRoutes.ts#L34-L38)
  - [executionTracker.ts](file:///D:/DataZen-v2/src/server/services/executionTracker.ts)
- **Issue**:
  - `POST /api/v1/executions/:execId/cancel` calls `cancelInFlightExecution`, but `executeUserReport` (`runnerService.ts`) and `prepareAndStreamExport` (`exportService.ts`) never register active `ExecutionSession`s with `executionTracker.ts`.
- **How to Fix**:
  - Register each running query's `ExecutionSession` with `executionTracker` before `conn.execute(...)` and unregister it in a `finally` block.

---

## 8. [MEDIUM / Scalability] Process-Local In-Memory Caches & Rate Limiters
- **Location**:
  - [rateLimit.ts](file:///D:/DataZen-v2/src/server/middleware/rateLimit.ts)
  - [downloadToken.ts](file:///D:/DataZen-v2/src/server/services/downloadToken.ts#L19) (`consumedJtis`)
  - [settingsService.ts](file:///D:/DataZen-v2/src/server/services/settingsService.ts#L6) (`maintenanceModeCached`)
- **Issue**:
  - All three use in-memory Node `Map`/boolean state. If DataZen is scaled to multiple processes/containers, rate limits, one-time download token replay checks, and maintenance-mode toggles will not synchronize across instances.
- **How to Fix**:
  - Keep single-instance for now, or back them with a shared store (Redis or Oracle table / periodic 5s DB refresh for `MAINTENANCE_MODE`) before horizontal scaling.

---

## 9. [LOW / Security] Login Endpoint Skips CSRF Without `Origin` / `Referer` Validation
- **Location**:
  - [csrf.ts](file:///D:/DataZen-v2/src/server/middleware/csrf.ts#L13-L16)
- **Issue**:
  - `POST /auth/login` bypasses `csrfProtection` (since there is no session yet) without checking `Origin` or `Referer` against `APP_BASE_URL`, leaving it theoretically exposed to login CSRF.
- **How to Fix**:
  - Verify `Origin` (or `Referer`) matches `new URL(env.APP_BASE_URL).origin` on `POST /auth/login` when present.

---

## 10. [LOW / Hygiene] `CORS_ORIGINS` Parsing & Dev Credential Files
- **Location**:
  - [app.tsx](file:///D:/DataZen-v2/src/app.tsx#L57)
  - [cred.txt](file:///D:/DataZen-v2/cred.txt), [dev-users.json](file:///D:/DataZen-v2/config/dev-users.json)
- **Issue**:
  - `env.CORS_ORIGINS.split(",")` does not `.map(s => s.trim()).filter(Boolean)`, which breaks origin matching if `.env` has spaces after commas.
  - `cred.txt` and `config/dev-users.json` contain plaintext dev passwords on disk.
- **How to Fix**:
  - Use `env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)` in `src/app.tsx`.
  - Ensure `cred.txt` and `config/dev-users.json` are excluded from production deployment artifacts.

---

## 11. [HIGH / Security — FIXED] `SYS_ADMIN` Permission Lockout Bypass via Spoofed `roleCode`
- **Location**: [adminIdentityService.ts](file:///D:/DataZen-v2/src/server/services/adminIdentityService.ts#L72-L99) (`updateRolePermissions`)
- **Issue**: `SYS_ADMIN_MINIMUM_PERMS` check trusted `req.body.roleCode` instead of looking up `ROLE_CODE` from `DZ_ROLES WHERE ROLE_ID = :1`.
- **Fix Applied**: `updateRolePermissions` now queries `DZ_ROLES` by `ROLE_ID` to determine `effectiveRoleCode`.

## 12. [HIGH / Security — FIXED] Cookie `secure` Flag Coupled to `NODE_ENV` Instead of `APP_BASE_URL`
- **Location**: [cookies.ts](file:///D:/DataZen-v2/src/server/auth/cookies.ts#L21)
- **Issue**: `NODE_ENV === "production"` over internal HTTP breaks auth cookies, while `NODE_ENV !== "production"` behind HTTPS omits `Secure`.
- **Fix Applied**: Aligned `secure = env.APP_BASE_URL.startsWith("https://")` with `app.tsx` HSTS/CSP settings.

## 13. [HIGH / Security & UX — FIXED] `POST /auth/logout` Blocked When Access Token Expired
- **Location**: [auth.ts](file:///D:/DataZen-v2/src/web/routes/auth.ts#L141-L154)
- **Issue**: `authenticateApi` rejected `POST /auth/logout` with `401` once `dz_at` expired, preventing cookie clearing and session cleanup.
- **Fix Applied**: `POST /auth/logout` now verifies `dz_at` optionally, revokes the session if present, always clears auth cookies, and redirects to `/login`.

## 14. [MEDIUM / Security — FIXED] Raw Oracle/Internal Error Messages in HTML Route `catch` Blocks
- **Location**: [errorMapper.ts](file:///D:/DataZen-v2/src/server/db/errorMapper.ts#L51-L57), [dashboards.tsx](file:///D:/DataZen-v2/src/web/routes/dashboards.tsx#L181), [visualBuilder.tsx](file:///D:/DataZen-v2/src/web/routes/visualBuilder.tsx#L70-L83), [sqlBuilder.ts](file:///D:/DataZen-v2/src/web/routes/sqlBuilder.ts#L43), [reports.ts](file:///D:/DataZen-v2/src/web/routes/reports.ts#L115)
- **Issue**: HTML partial `catch` blocks rendered `(err as Error).message` directly instead of sanitizing non-`AppError` / Oracle errors in production.
- **Fix Applied**: Added `safeErrorMessage(err)` and applied it across all HTML `catch` blocks.

## 15. [MEDIUM / Security — FIXED] Production Env Validation & Dangerous Oracle Package Blocklist
- **Location**: [env.ts](file:///D:/DataZen-v2/src/server/config/env.ts#L118-L133), [validator.ts](file:///D:/DataZen-v2/src/server/domain/sqlmode/validator.ts#L11-L119)
- **Issue**: `validateEnv` allowed `CORS_ORIGINS=*` and missing `LDAP_USER_SEARCH_BASE` in production; `validateAdminSql` did not block `UTL_HTTP`, `UTL_FILE`, `DBMS_XMLGEN`, `DBMS_SQL`, `HTTPURITYPE`, etc.
- **Fix Applied**: Added production validation checks in `env.ts`, `FORBIDDEN_PACKAGES` in `validator.ts`, and a 10s `loadMaintenanceModeState` refresh in `server.ts`.
