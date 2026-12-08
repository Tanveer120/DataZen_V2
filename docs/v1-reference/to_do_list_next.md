# DataZen — Complete Migration & Rebuild TODO List (Zero-React + HTMX + Active Directory)

**Target Architecture:** Node.js 22 LTS + Express 5 + `@kitajs/html` (Zero-React Server-Rendered HTML) + HTMX + Alpine.js + Vanilla CodeMirror 6 + Oracle (`oracledb` thin mode) + Active Directory (LDAPS)  
**Companion Plan:** [DataZen_Implementation_Plan_NoReact_HTMX.md](file:///d:/DataZen/DataZen_Implementation_Plan_NoReact_HTMX.md)  
**Schema:** `DZAPP` (`DZ_*` tables, `DZ_TMP_*` GTTs, `DZAPP_READ` role)  

---

## How to Use This Document
1. **Phases are dependency-ordered.** Do not begin a phase until the previous phase's **Exit Criteria** pass.
2. **Every checkbox is a single concrete unit of work.**
3. **Non-negotiable invariants** (enforced from Day 1, never retrofitted):
   - Every user-supplied value is an Oracle bind variable, never SQL text.
   - All SQL identifiers originate from validated Oracle metadata, never request input.
   - One Oracle connection owns an entire execution (`ExecutionSession` + `AsyncLocalStorage` guard).
   - Published report versions are immutable (repository + Oracle trigger).
   - Zero passwords, hashes, or salts in `DZAPP` (AD LDAPS bind only).
   - LDAP filters/DNs are RFC 4515 escaped; `AD_OBJECT_GUID` is the immutable identity anchor.
   - `@kitajs/html` auto-escaping is mandatory; raw HTML interpolation is banned by ESLint.
   - Single Node process (`PM2 fork × 1`) until cross-worker cancellation/input-spill is enabled.

---

## Phase 0 — Environment, Oracle & Active Directory Proofs

**Objective:** Replace every assumption with measured facts in `docs/phase0-findings.md` before writing production code.

### 0.1 Toolchain & Platform Prerequisites
- [x] Verify Node.js 22 LTS (`node -v` → `v22.17.1`) and npm 10+ (`npm -v` → `10.9.2`) on dev & target Windows Server
- [x] Verify Git (`2.50.1.windows.1`) and TypeScript 5.x (`tsc 5.9.3`, `tsx v4.23.12`)
- [ ] Verify `@kitajs/html`, `htmx.org`, `alpinejs`, `@tailwindcss/cli`, `esbuild`, and `@codemirror/*` install cleanly with zero React dependencies (`react` / `react-dom` absent from `package-lock.json`)
- [x] Verify Oracle 19c+/23ai reachable via Easy Connect (`ORACLE_HOST:ORACLE_PORT/ORACLE_SERVICE`)
- [x] Record Oracle version (`21c XE 21.3.0.0.0`), edition, character set (`AL32UTF8`), CDB/PDB topology (`XEPDB1`), `NLS_*` defaults, and DB timezone (`+00:00` / `+05:30`)
- [x] Confirm `ALL_TAB_PRIVS`, `ALL_TAB_COLUMNS`, `ALL_OBJECTS` readable (`V$SESSION` needs explicit `GRANT SELECT ON V_$SESSION`)
- [ ] Confirm `DZAPP` has `SELECT` via `DZAPP_READ` on corpus targets and **zero** DML/DDL on business schemas

### 0.2 Oracle Driver & Streaming Proofs (Carry-Forward + Verification)
- [x] Verify `oracledb` 6.x thin-mode pool create/borrow/return/close (`poolMin/Max/Increment/Timeout`)
- [x] Confirm manual `ALTER SESSION` helper on checkout (`pool.sessionCallback` avoided per v1 thin-mode finding)
- [x] Confirm `AsyncLocalStorage` nested-acquisition guard throws when acquiring a 2nd connection inside an execution (`tests/phase0/14-async-local-storage.ts`)
- [x] Prove GTT same-session affinity (`DZ_TMP_TEXT`): `executeMany` 50k rows on conn A → conn A sees 50k, conn B sees 0 (`tests/phase0/12-gtt-affinity.ts`)
- [x] Prove `toQueryStream()` + `exceljs` `WorkbookWriter` (`useSharedStrings: false`) over 100k–500k rows with bounded RSS (`tests/phase0/15-streaming-xlsx.ts`: 100k rows in 1.75s, 89→138 MB RSS)
- [x] Prove `callTimeout` + `conn.break()` on client disconnect (`req.on('close')`) returns `V$SESSION` to baseline (`tests/phase0/08-cancel.ts`)

### 0.3 Active Directory (LDAPS) Proofs
- [ ] Confirm LDAPS port `636` reachable from app host; record DC hostnames (primary + failover)
- [ ] Obtain enterprise Root CA cert (`AD_TLS_CA_PATH`); validate TLS chain with `rejectUnauthorized: true` (never `false`)
- [ ] Confirm read-only service account (`gMSA` or dedicated service account) bind succeeds and has zero write permissions
- [ ] Search a test user by `sAMAccountName` and `userPrincipalName`; record returned attributes (`objectGUID`, `objectSid`, `distinguishedName`, `displayName`, `mail`, `department`, `title`, `userAccountControl`, `msDS-User-Account-Control-Computed`, `pwdLastSet`, `accountExpires`, `lockoutTime`, `whenChanged`)
- [x] Verify `sidToString()` little-endian binary conversion & RFC 4515 `escapeLdapFilter()` (`tests/phase0/16-ad-sid-and-filter.ts`)
- [ ] Perform base-scope search on user's exact DN for `tokenGroups` against live DC; verify `sidToString()` matches ADUC (including nested groups and primary group `Domain Users`)
- [ ] Capture exact `ldapts` error strings for all 5 AD bind failure codes: `52e` (bad password), `533` (disabled), `775` (locked), `532` (expired), `773` (must change password)
- [ ] Record domain lockout threshold & window (to calibrate `DZ_LOGIN_ATTEMPTS`)
- [ ] Collect real AD group SIDs for `SYS_ADMIN`, `REPORT_ADMIN`, `USER`, `AUDITOR`

### 0.4 Deliverables
- [x] Write `docs/phase0-findings.md` with `VALIDATED` / `FAILED` / `DEFERRED` tags and evidence (updated with Probes 14–16)
- [ ] Write `docs/ad-integration.md` with captured attributes, SIDs, and error strings (pending live DC credentials)

**Phase 0 Exit Criteria:** Thin-mode GTT affinity proven; LDAPS 636 + `AD_TLS_CA_PATH` + `tokenGroups` + `sidToString()` proven; all 5 AD bind sub-codes captured; zero React packages in dependency tree.

---

## Phase 1 — Repository Foundation, Express 5, `@kitajs/html` & Oracle Pool

**Objective:** A clean, observable, single-process Node.js + Express 5 + HTMX skeleton connected to Oracle.

### 1.1 Project & Build Setup
- [x] Initialize single-package `package.json` (`type: "module"`, zero workspaces, zero React/Next/Vite)
- [x] Configure `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`, `jsx: "react-jsx"`, `jsxImportSource: "@kitajs/html"`)
- [x] Configure `eslint.config.mjs`: ban `react*`, `dangerouslySetInnerHTML`, and enforce import boundaries (`web/views` never imports `server/repositories` or `server/db`)
- [x] Vendor `htmx.min.js` and `alpine.min.js` into `public/js/` (zero external CDN calls on intranet)
- [x] Configure Tailwind CSS v4 (`@tailwindcss/cli`) + `src/web/styles/tokens.css` → `public/css/app.css`
- [x] Add `.env.example` (with `ORACLE_*`, `LDAP_*`, `AD_TLS_CA_PATH`, `SESSION_SECRET`, `DOWNLOAD_TOKEN_SECRET`, limits) and `.gitignore`

### 1.2 Config, Logging & Oracle Core
- [x] Implement `src/server/config/env.ts` (Zod validation + semantic startup invariants: `ORACLE_POOL_MAX > MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE`, `AD_TLS_CA_PATH` exists in prod, `SESSION_SECRET !== DOWNLOAD_TOKEN_SECRET`)
- [x] Implement `src/server/config/logger.ts` (Pino + `pino-roll` daily rotation, strict redaction paths for cookies/tokens/passwords/binds)
- [x] Implement `src/server/db/pool.ts` (`initPool`, `withConnection`, `getPoolStats`, `closePool`, manual `ALTER SESSION` setup, non-fatal startup retry if Oracle temporarily down)
- [x] Implement `src/server/db/raw.ts` (`uuidToRaw` / `rawToUuid` helpers for `RAW(16)` IDs + byte-order unit tests)
- [x] Implement `src/server/db/errorMapper.ts` & `src/server/domain/errors/AppError.ts` (safe categorized error responses)

### 1.3 Express App, Middleware & Base HTML Shell
- [x] Implement `src/app.tsx` with explicit middleware order: `helmet` (strict CSP, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`) → `cors` → `requestId` → `pinoHttp` → `cookieParser` → `express.urlencoded` / `express.json` → `rateLimit` → static `public/` → routes → `notFound` → `errorHandler`
- [x] Implement `/api/health` and `/api/ready` endpoints (checks Oracle pool)
- [x] Implement `src/web/views/layouts/AppShell.tsx` & `AuthShell.tsx` using `@kitajs/html` + explicit `esc()` XSS helper (`<body hx-headers='{"x-dz-csrf": ...}'>`, skip-to-content link, collapsible sidebar, toast container)
- [x] Implement base UI primitives in `src/web/views/components/Primitives.tsx` (`Button`, `Badge`, `SurfacePanel`, `EmptyState`, `ErrorState`)
- [x] Implement `database/migrate.ts` (SHA-256 tracking in `DZ_SCHEMA_MIGRATIONS`, `SELECT ... FOR UPDATE` sentinel lock, PL/SQL `--@delimiter $$` splitting)

### 1.4 Verification
- [x] Unit tests for `env.ts` invariants, `uuidToRaw`/`rawToUuid`, `errorMapper.ts`, `migrate.ts` splitter, and HTML escaping in `@kitajs/html` (`tests/unit/phase1.test.tsx`)
- [x] Verify `npm run build` (`build:css` + `tsc`), `npm run typecheck`, `npm run lint`, and `npm run test` all pass with 0 errors

**Phase 1 Exit Criteria:** App boots cleanly, `/api/health` and `/api/ready` report Oracle status, bad `.env` fails fast with itemized errors, `SIGTERM` drains pool cleanly, HTML shell renders with HTMX/Alpine loaded locally.

---

## Phase 2 — Active Directory Authentication, Sessions & CSRF

**Objective:** Domain users sign in over LDAPS with zero passwords stored in Oracle; sessions use `SameSite=Lax` cookies + double-submit CSRF.

### 2.1 Database Identity Schema
- [x] Create `database/migrations/V0001__create_identity.sql`: `DZ_USERS` (anchored on `AD_OBJECT_GUID`, `AD_OBJECT_SID`, `SAM_ACCOUNT_NAME`, `APP_ENABLED`, zero password columns), `DZ_ROLES`, `DZ_PERMISSIONS`, `DZ_ROLE_PERMISSIONS`, `DZ_USER_ROLE_OVERRIDES` (`GRANT`/`DENY`), `DZ_AD_GROUP_ROLE_MAPPINGS`, `DZ_USER_SESSIONS` (hashed `REFRESH_HASH`, `PERMISSION_EPOCH`), `DZ_LOGIN_ATTEMPTS`
- [x] Create `database/seeds/S0001__roles_permissions.sql` (permissions catalogue + `SYS_ADMIN`, `REPORT_ADMIN`, `USER`, `AUDITOR` roles)
- [x] Create `scripts/bootstrap-ad-group.ts` CLI to seed the initial `SYS_ADMIN` `DZ_AD_GROUP_ROLE_MAPPINGS` row before anyone logs in

### 2.2 AD LDAPS Module (`src/server/auth/ad/`)
- [x] `client.ts`: `ldapts` LDAPS client factory using `AD_TLS_CA_PATH`, multi-DC sequential failover (3s connect timeout, 5-min sticky good DC)
- [x] `filter.ts`: RFC 4515 `escapeFilter()` + pre-check rejecting raw `\00` or >256 chars
- [x] `sid.ts`: `sidToString(Buffer)` little-endian binary converter
- [x] `attrs.ts`: `userAccountControl` & `msDS-User-Account-Control-Computed` bit flags (`ACCOUNTDISABLE`, `LOCKOUT`, `PASSWORD_EXPIRED`)
- [x] `errors.ts`: `parseAdBindError()` mapping `525`/`52e` (collapsed generic 401), `530`/`531`/`532`/`533`/`701`/`773`/`775`, and `LDAP_UNAVAILABLE` (503)
- [x] `groupResolver.ts`: Base-scope search on user DN for `tokenGroups`, cached by `whenChanged`
- [x] `authenticate.ts`: `DirectoryPort` + `AdDirectoryAdapter` (service search → timing-parity throwaway bind if 0 entries → reject >1 entry `AUTH_DIRECTORY_AMBIGUOUS` → check AD state flags → dedicated short-lived user bind → resolve `tokenGroups` SIDs)

### 2.3 Sessions, Cookies, CSRF & Middleware
- [x] `src/server/auth/jwt.ts` & `cookies.ts`: Issue `dz_at` (JWT, 15m), `dz_rt` (random 32B, hashed in `DZ_USER_SESSIONS`), `dz_csrf` (random 32B). Set **`SameSite=Lax`** on `dz_at` and `dz_rt` so Outlook/Teams deep links preserve sessions
- [x] Refresh rotation with reuse detection (`ROTATED_FROM` chain revocation in `authService.ts`)
- [x] Persistent per-username pre-bind gate (`DZ_LOGIN_ATTEMPTS`, 5 failures/15min → blocks before AD bind to prevent domain lockout DoS) + per-IP login limiter
- [x] `src/server/middleware/csrf.ts`: Constant-time check of `x-dz-csrf` header == `dz_csrf` cookie on all `POST`/`PUT`/`PATCH`/`DELETE` routes (except `/auth/login`)
- [x] `src/server/middleware/authenticate.ts`: Verify `dz_at`, auto-refresh via `dz_rt` on `GET` page navigations, return `401` on API requests; `authorize()` RBAC guard
- [x] `src/web/routes/auth.ts` + `views/LoginView.tsx`: Clean login page with distinct inline alerts (`role="alert"`) and open-redirect guard

### 2.4 Verification
- [x] Unit tests (`tests/unit/phase2-ad.test.ts`, `tests/unit/phase2-auth.test.ts`): 12 hostile LDAP payloads, `sidToString()`, `parseAdBindError()`, `msDS-User-Account-Control-Computed`, `(groups ∪ GRANT) \ DENY`, JWT sign/verify, open-redirect guard, CSRF double-submit, and 6th-attempt pre-bind throttle blocking AD bind
- [ ] Live Oracle + AD DC integration run (pending Oracle `DZAPP` migration + Domain Controller credentials)

**Phase 2 Exit Criteria:** Real domain user signs in via LDAPS; `USER` with no mapped group gets `AUTH_NOT_ENTITLED`; 6th wrong password is blocked pre-bind; zero password columns/code exist.

---

## Phase 3 — User Mirror, Roles, AD Group Mappings & RBAC Admin

**Objective:** Admins manage roles, AD group mappings, overrides, and user lockouts completely through HTMX admin pages.

### 3.1 Repositories & Services
- [x] `src/server/repositories/adminIdentityRepo.ts` (user mirror, roles/permissions, AD group mappings, overrides, sessions, login attempts)
- [x] `src/server/auth/permissions.ts`: Pure resolver `(groupMappings ∪ GRANT_overrides) \ DENY_overrides`, 60s session cache + immediate invalidation on mapping/role/override change
- [x] `src/server/services/adminIdentityService.ts` (last-admin protection, self-disable prevention, `SYS_ADMIN` minimum permissions, SID validation, session revocation)

### 3.2 HTMX Admin UI (`src/web/routes/adminIdentity.ts` & `src/web/views/admin/`)
- [x] `/admin/users`: Searchable user mirror table
- [x] `/admin/users/:userId`: Detail view showing AD attributes (`AD_OBJECT_GUID`, `AD_OBJECT_SID`), enable/disable, revoke all sessions, and `GRANT`/`DENY` override form
- [x] `/admin/roles`: Role × permission matrix with save & `SYS_ADMIN` protection
- [x] `/admin/directory`: `DZ_AD_GROUP_ROLE_MAPPINGS` list + create form
- [x] `/admin/signins`: `DZ_LOGIN_ATTEMPTS` feed showing outcomes, IPs, and AD sub-codes (`775`, `52e`, etc.)

### 3.3 Verification
- [x] Unit tests (`tests/unit/phase3-admin.test.ts`): self-disable prevention, last-admin protection, `SYS_ADMIN` core permission protection, SID validation, `authorize()` RBAC guard, and `AdminUsersView` XSS escaping
- [ ] Live Oracle + AD integration run (pending `DZAPP` migration + live DC for "Test a User" tool)

**Phase 3 Exit Criteria:** Admin maps AD group → role, tests user resolution live, applies `DENY` override, and disables a user whose active session terminates on the next request.

---

## Phase 4 — Data Sources, Report Domain, Versioning & Per-Report Permissions

**Objective:** Immutable report versioning, DBA-approved data source introspection, and per-report/column-level RBAC.

### 4.1 Database & Core Services
- [x] Migrations `V0002` (`DZ_DATA_SOURCES`, `DZ_DATA_SOURCE_COLUMNS`), `V0003` (`DZ_REPORT_CATEGORIES`, `DZ_REPORTS`, `DZ_REPORT_VERSIONS` + `DZ_RV_ONE_PUBLISHED_UK` & `DZ_RV_ONE_DRAFT_UK`), `V0004` (columns, filter fields, operators, parameters), `V0005` (`DZ_REPORT_PERMISSIONS`, `DZ_REPORT_COLUMN_RESTRICTIONS`), `V0011` (`DZ_RV_IMMUTABLE_TRG` immutability trigger), `V0012` (indexes), `S0003` (categories)
- [x] `dataSourceRepo.ts` & `dataSourceService.ts`: Discover objects in `ALL_TAB_PRIVS`/`ALL_OBJECTS`, register, introspect columns, re-introspect with diff, deactivate
- [x] `reportRepo.ts` & `reportLifecycleService.ts`: Create report + v1 `DRAFT`, clone published → new `DRAFT` (1 draft limit), transactional publish (supersede old `PUBLISHED` + publish new + update `CURRENT_VERSION_ID`)
- [x] `authorizeReportAccess()` helper: Enforce `CAN_RUN` / `CAN_EXPORT` when `DZ_REPORT_PERMISSIONS` has rows (falling back to route RBAC when empty) + filter hidden columns from `DZ_REPORT_COLUMN_RESTRICTIONS`
- [x] Enforce `publishedOnly = true` on `/reports` library for non-builders (users without `report.create`)

### 4.2 HTMX Admin UI
- [x] `/admin/datasources`: Available vs registered views, register + introspect, re-introspect
- [x] `/admin/reports` & `/admin/reports/:reportId`: All reports, create draft form, version history + Publish action
- [x] `/reports`: User-facing Report Library (published reports only for standard users, no "New Report" / "Manage" buttons unless `report.create`)

### 4.3 Verification
- [x] Unit tests (`tests/unit/phase4-reports.test.ts`): Oracle type mapping, `authorizeReportAccess` (`canRun`/`canExport`, empty-table fallback, column restrictions), and `ReportLibraryView` standard-user UI gating
- [ ] Live Oracle integration run (pending `DZAPP` migration for trigger test)

**Phase 4 Exit Criteria:** Full report lifecycle (`DRAFT → TESTING → PUBLISHED → SUPERSEDED → ARCHIVED`) works; immutability proven at API and DB trigger levels.

---

## Phase 5 — Existing-SQL Report Builder (Vanilla CodeMirror 6 + HTMX)

**Objective:** Admins paste production Oracle queries, run Describe, configure metadata, test 100 rows, and publish—without React.

### 5.1 Backend SQL Mode Engine
- [x] `domain/sqlmode/validator.ts`: Single `SELECT`/`WITH` statement, no trailing `;`, no `FOR UPDATE`, top-level `ORDER BY` warning, `/* DATAX_FILTERS */` rules, reserved bind-prefix check
- [x] `domain/sqlmode/classify.ts`: Wrappability classifier + warnings (window functions, aggregates, `ROWNUM`)
- [x] `describeService.ts`: Wrap `SELECT * FROM (<sql>) WHERE 1=0` with `NULL` probe binds, extract column metadata, flag expression columns, compute `NEW`/`REMOVED`/`TYPE_CHANGED` diff
- [x] `sqlReportService.ts`: Save SQL draft with `DEFINITION_HASH`, run 100-row Test execution (`report.create` gated)

### 5.2 Zero-React Builder UI (`/reports/:id/build-sql`)
- [x] `src/web/client/sql-editor.ts` (bundled via `esbuild` → `public/js/sql-editor.js`): Vanilla CodeMirror 6 with `@codemirror/lang-sql` syncing to `<textarea name="sqlText">`
- [x] **Layout rule:** `#sql-editor` placed **outside** HTMX-swapped targets (`#describe-results-panel`, `#test-results-panel`) so undo history and cursor position survive Describe and Test swaps
- [x] HTMX Describe action (`hx-post` → swaps `#describe-results-panel` with `NEW`/`REMOVED`/`TYPE_CHANGED` diff badges)
- [x] Alpine.js tabs (`Describe & Diff`, `Test Preview` 100-row grid) + Save Draft action

### 5.3 Verification
- [x] Unit tests (`tests/unit/phase5-sqlmode.test.ts`): SQL validator, `PLACEHOLDER` token rules, wrappability classifier, Describe diff, and `#sql-editor` isolation / XSS escaping
- [ ] Live Oracle SQL corpus integration run (pending `DZAPP` migration)

**Phase 5 Exit Criteria:** Admin pastes a complex CTE/analytic query, runs Describe, configures filters/parameters, tests 100 rows, and publishes—with CodeMirror undo history preserved across swaps.

---

## Phase 6 — Query Compiler & HTMX Report Runner

**Objective:** Safe bind-only query compilation and a fast, keyboard-accessible HTMX Report Runner.

### 6.1 Pure Query Compiler (`src/server/domain/`)
- [x] `operators/catalogue.ts` & `filters/filterTree.ts`: 16-operator catalogue, LIKE wildcard escaping, Zod schema (`MAX_FILTER_DEPTH=5`, `MAX_FILTER_NODES=100`), `pruneTree()`, `authorizeTree()`
- [x] `compiler/compiler.ts` & `compiler/binds.ts`: Pipeline requiring `AuthorizationContext` (`WRAP` / `PLACEHOLDER` → SQL + Node projection → bound filters → sort with `NULLS` placement → bound `OFFSET`/`FETCH` pagination → `assertAllPlaceholdersBound()` backstop)

### 6.2 HTMX Report Runner (`/reports/:id/run`)
- [x] Server renders initial page with `UserReportDefinition` (zero SQL / `sourceExpression` fields)
- [x] **Form state & in-flight edit preservation:** `+ Condition` and Remove buttons use `hx-post="/reports/:id/partials/filter-tree"` with `hx-include="closest form"` so typed filter values, checked columns, and parameters are never wiped out
- [x] **Debounce & race prevention:** Field selector changes use `hx-get="/reports/:id/partials/filter-row"` with `hx-trigger="change delay:150ms"` and `hx-sync="closest form:replace"`; active text inputs use `hx-preserve`
- [x] `POST /reports/:id/execute` targets `#results-panel`, returning semantic `<table>` with sticky header (`position: sticky`), `tabular-nums`, pagination controls, and row/timing strip
- [x] Keyboard shortcut via Alpine.js: `Ctrl+Enter` submits runner form

### 6.3 Verification
- [x] Compiler matrix + **60-payload SQL injection suite** + HTMX runner assertions (`tests/unit/phase6-compiler.test.ts`)
- [ ] E2E Playwright test: build nested AND/OR filter via keyboard alone, sort, page, verify row content (scheduled for Phase 12 E2E)

**Phase 6 Exit Criteria:** User runs report with nested AND/OR filters, selects columns, sorts, and pages with zero React/Zustand and zero wiped form inputs.

---

## Phase 7 — Execution Engine, GTT Large Inputs & Concurrency Controls

**Objective:** Support 50,000-value paste/file filters via Oracle GTTs, safe cancellation, timeouts, and concurrency semaphores.

- [x] Migration `V0007` (`DZ_REPORT_EXECUTIONS`) and `V0010` (`DZ_TMP_TEXT`, `DZ_TMP_NUMBER`, `DZ_TMP_DATE` `ON COMMIT PRESERVE ROWS`)
- [x] `executionSession.ts` + `AsyncLocalStorage` nested-acquisition guard wired into `pool.ts` (`getConnection()`) + `gtt.ts` (`loadTextGtt`/`loadNumberGtt` 5,000-row `executeMany` batches + `truncateSessionGtts`)
- [x] `inputService.ts` + `POST /api/v1/inputs` / `DELETE /api/v1/inputs/:ref` (5 MB limit, coercion, dedup, 50k cap, TTL, user ownership)
- [x] `semaphore.ts` (global, per-user `429` limits) + `executionTracker.ts` + `POST /api/v1/executions/:execId/cancel` (`conn.break()`)
- [x] Unit tests (`tests/unit/phase7-execution.test.ts`): `AsyncLocalStorage` nested-connection guard, 50k input parsing/dedup/ownership, semaphores, and cancellation
- [ ] Live Oracle `@oracle` soak/50k integration test (pending `DZAPP` migration)

**Phase 7 Exit Criteria:** 50,000 pasted values filter a report in <2s with proven session isolation, clean cancellation, and zero connection leaks.

---

## Phase 8 — Streaming Excel Export

**Objective:** Memory-safe 500,000-row XLSX downloads streamed directly to disk.

- [x] `exportService.ts`: Oracle `queryStream()` → `exceljs` `WorkbookWriter` (`useSharedStrings: false`), typed numbers/dates, frozen bold header, autofilter, **formula-injection neutralization** (`=`, `+`, `-`, `@`, `\t`, `\r`), `MAX_ROWS_EXPORT` truncation notice
- [x] `downloadToken.ts` + `exports.tsx`: Single-use 60s JWT download token (`POST /reports/:id/export` → `GET /exports/download?token=...`)
- [x] **Pre-first-byte error handling:** If Oracle fails before streaming starts, `GET /exports/download` returns a **styled HTML error page** (`renderExportErrorHtml`)—never raw JSON
- [x] Unit tests (`tests/unit/phase8-export.test.ts`): single-use JWT download tokens, formula-injection neutralization, filename sanitization, HTML error rendering, and `WorkbookWriter` round-trip verification
- [ ] Live Oracle 500k export RSS integration run (pending `DZAPP` migration)

**Phase 8 Exit Criteria:** 500k-row export streams within memory budget, opens cleanly in Excel, and pre-stream errors render cleanly in the browser.

---

## Phase 9 — Saved Templates & Compatibility Engine

**Objective:** Users save runner configurations as templates that safely survive report evolution.

- [x] Migration `V0006` (`DZ_REPORT_TEMPLATES`, `DZ_REPORT_FAVORITES`)
- [x] `compatibilityService.ts` & `domain/versioning/compatibility.ts`: `VALID` / `NEEDS_REVIEW` (auto-repair dropped columns/filters) / `INVALID` (block + diagnostics) / `MIGRATED`
- [x] Publish-time batch template revalidation inside `publishService`
- [x] HTMX UI: `SaveTemplateDialog` (`<dialog>`), `/templates` library with compatibility badges, and `INVALID` reconciliation modal; `/executions` user history

**Phase 9 Exit Criteria:** Republishing a report with a removed column marks affected templates `NEEDS_REVIEW`, auto-repairs on open, and surfaces clear diagnostics.

---

## Phase 10 — Visual Report Builder

**Objective:** No-code report authoring over DBA-approved views.

- [x] `domain/visual/` (`schema.ts`, `aliases.ts`, `joins.ts`, `queryBuilder.ts`): `T0..Tn` aliases, ≤3 INNER/LEFT equi-joins, cycle check, admin base filter binds
- [x] `visualReportService.ts` + `/reports/:id/build-visual` Alpine/HTMX 6-step wizard (Source → Columns → Filters → Parameters → Sorting → Review with read-only CodeMirror SQL preview + 100-row Test)
- [x] Unit snapshot + rejection tests + Playwright E2E test (Playwright E2E spec gated on `E2E_BASE_URL` for live server)

**Phase 10 Exit Criteria:** Admin builds a joined visual report, previews bind-only SQL, publishes, and users run it identically to SQL-mode reports.

---

## Phase 11 — Audit Trail, Settings & Admin Consoles

**Objective:** Complete operational visibility and compliance auditability.

- [x] Migrations `V0008` (`DZ_AUDIT_EVENTS`), `V0009` (`DZ_APPLICATION_SETTINGS`), `V0013` (indexes)
- [x] `auditService.ts`: Out-of-transaction writes, secret/bind-value redaction, full event catalogue coverage
- [x] `/admin/audit` (HTMX filter panel + detail drawer + Copy as JSON), `/admin/executions` (all executions + p50/p95 stats), `/admin/settings` (live DB overrides), `/admin/system` (pool/AD/migration status)
- [x] `scripts/retention.ts` for execution/audit/login-attempt cleanup

**Phase 11 Exit Criteria:** Every auth, admin, publish, and execution event is queryable in `/admin/audit` with zero leaked secrets or bind values.

---

## Phase 12 — Hardening, Accessibility & Security Verification

**Objective:** Prove every security, caching, and accessibility claim automatically in CI.

- [x] Route-guard enumeration test walking every route in `src/web/routes/` and `src/api/` (fails CI if any route lacks an explicit auth/permission guard)
- [x] Dependency & bundle audit: verify zero `react*`, `next`, `zustand`, `@tanstack/react-query` in `package.json`; verify `htmx`/`alpine`/`sql-editor` work offline with zero external CDN requests
- [x] XSS & HTML safety audit: verify zero unescaped raw HTML in `@kitajs/html` views; test hostile HTML payloads in report cell output
- [x] SQL (60 payloads) + LDAP (12 payloads) injection suites green in CI
- [x] Rate-limit + CSRF + `Cache-Control: private, no-store` verification tests
- [x] Playwright + `@axe-core/playwright` scan: zero critical/serious WCAG 2.1 AA violations on Login, Library, Runner, and Templates; full keyboard-only pass on `FilterBuilder` (spec in `tests/e2e/phase12-a11y.spec.ts`, gated on `E2E_BASE_URL` for live server)
- [x] Chaos tests: Oracle down (503), AD down (503 on login, existing sessions survive), query timeout (504), client disconnect mid-stream (connection released)

**Phase 12 Exit Criteria:** Zero critical/serious security or accessibility findings; all automated CI gates green.

---

## Phase 13 — Intranet Deployment, Cutover & UAT

**Objective:** Deploy cleanly on the office Windows Server for LAN + VPN users, migrate v1 reports, and retire v1.

### 13.1 Packaging & Windows Server Setup
- [x] `scripts/package-release.mjs`: builds `public/css/app.css`, `public/js/sql-editor.js`, `dist/`, and packages release zip (`release/datazen-v2.zip`)
- [x] `deploy/ecosystem.config.cjs`: PM2 `fork` mode, `instances: 1`, `--env-file=C:\DataZen\config\.env`, `UV_THREADPOOL_SIZE=32`, `--max-old-space-size=1536`
- [x] Windows hardening: dedicated low-privilege service account, NTFS ACLs on `config\.env` & `AD_TLS_CA_PATH`, antivirus exclusion on `C:\DataZen\logs`, NSSM/PM2 reboot auto-start runbook (`deploy/windows-hardening-and-tls.md`; server reboot verification pending target Windows Server)
- [x] HTTPS TLS termination (`deploy/nginx-intranet.conf` with `proxy_buffering off` for SSE/streaming) + internal DNS + VPN split-tunnel/DNS checklist
- [x] Windows Task Scheduler jobs: `deploy/healthcheck.ts` (every 5 min) + `scripts/retention.ts` (nightly)

### 13.2 v1 → v2 Cutover (`RPTAPP` → `DZAPP`)
- [x] User reconciliation script (`database/scripts/reconcile-v1-users.ts`, `sAMAccountName` → AD lookup producing `docs/cutover-user-map.md`)
- [x] Cutover runbook (`docs/cutover-runbook.md`: freeze v1, export `RPTAPP` Data Pump backup)
- [x] `DZAPP` schema migrations `V0001`–`V0013` + `S0001`–`S0003`, seed initial `SYS_ADMIN` AD group via `scripts/bootstrap-ad-group.ts`
- [x] Idempotent `database/scripts/migrate-from-v1.ts` (re-keying reports, versions, templates, favorites, and permissions by AD identity; never copying password hashes)
- [ ] Re-introspect data sources and re-describe all migrated SQL versions (execute on live `DZAPP` during cutover window)
- [x] Load test script (`scripts/load-test.ts`: 25–50 concurrent LAN/VPN users, mixed paging + XLSX export, p50/p95 + RSS check)
- [ ] UAT sign-off with real report admins and standard users; switch DNS; archive v1 after 2-week parallel read-only window

**Phase 13 Exit Criteria:** Accessible over LAN, Wi-Fi, and VPN via HTTPS; automatic recovery across server reboot; UAT signed off; v1 cleanly retired.
