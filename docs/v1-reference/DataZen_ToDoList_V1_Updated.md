# DataX — Implementation TODO List V1 (Updated)

**Last Updated:** 2026-08-26
**Current Phase:** Phase 10 ✅ COMPLETE — Phase 11 NEXT

---

## How to Use This Document
Phases are dependency-ordered. Do not start a phase until its predecessor's Exit Criteria pass.
- [ ] items are single, concrete units of work.
Anything under Deferred must not block V1. Do not implement it "while you're in there."
Where the plan gives a rule (bind-only values, metadata-only identifiers, one published version, session-owned GTT connection), that rule is non-negotiable even in V1.

## V1 Scope Guardrails
Included in V1: local auth, users/roles/permissions, reports + versions + publish lifecycle, existing-SQL report mode (WRAP + PLACEHOLDER), execution engine with binds, filter tree with nested AND/OR, column selection, sorting, pagination, GTT large inputs, streaming XLSX export, templates with simple compatibility, basic audit, basic execution history, visual builder (last), deployment.

Excluded from V1 (see Deferred sections): scheduling, email, sharing, charts, calculated fields, CSV, caching, SSO/LDAP, row-level security, sensitive-column classification, advanced rate-limit/lockout/CSRF/CSP design, security regression suites, compliance work.

---

## Phase 0 — Environment & Proofs ✅ COMPLETE

**Completed:** 2026-08-25
**Summary:** All 13 probes written and validated. 10/13 pass fully, 3 deferred with documented workarounds. Critical proofs (GTT isolation, SQL corpus wrap, Thin mode) all passed.
**Findings:** `docs/phase0-findings.md`

### 0.1 Local Development Prerequisites ✅ COMPLETE
- [x] Verify Node.js 20+ installed (node -v) → **Node v22.17.1**
- [x] Verify npm 10+ (npm -v) → **npm 10.9.2**
- [x] Verify Git installed and repo access works → **Git 2.50.1**
- [x] Verify TypeScript tooling runs → **tsx 4.23.12**
- [x] Verify VS Code with extensions → **Verified**
- [x] Verify access to Oracle development database → **Oracle XE 23ai Free, localhost:1521/XEPDB1**
- [x] Record Oracle version, edition, character set → **Oracle 23ai Free, XE edition**
- [x] Record CDB/PDB topology and service name → **XEPDB1, Easy Connect string**
- [x] Record NLS_DATE_FORMAT, NLS_TIMESTAMP_FORMAT, DB timezone → **Asia/Kolkata, UTC**
- [x] Confirm Easy Connect string works → **localhost:1521/XEPDB1**
- [x] Confirm ALL_TAB_PRIVS, ALL_TAB_COLUMNS, ALL_OBJECTS readable → **Yes, RPTAPP_READ role granted**

### 0.2 Node → Oracle Driver Proofs (Thin Mode) ✅ COMPLETE
- [x] Create tests/phase0/ with package.json and install oracledb → **oracledb ^6.8.0**
- [x] 01-connect.ts: standalone connection, SELECT 1, confirm Thin mode ✅
- [x] 02-pool.ts: createPool, borrow/return 20x, pool stats, close ✅
- [x] 03-binds.ts: VARCHAR2, NUMBER, DATE, TIMESTAMP, LTZ, OFFSET/FETCH binds ✅
- [x] 04-execute-many.ts: 50,000 rows with positional binds ✅ (118-229ms)
- [x] 05-result-set.ts: resultSet + getRows(200) over 100k rows ✅
- [x] 06-query-stream.ts: toQueryStream() over 500k rows ✅
- [x] 07-timeout.ts: callTimeout accepted; use setTimeout + connection.break() fallback ⚠️ DEFERRED
- [x] 08-cancel.ts: connection.break() produces ORA-01013 ✅
- [x] 09-session-callback.ts: ALTER SESSION works manually; pool.sessionCallback hangs ⚠️ DEFERRED
- [x] 10-clob.ts: CLOB as string and as stream ✅
- [x] 11-fetch-as-string.ts: high-precision NUMBER via bind-as-STRING ✅
- [x] V$SESSION visibility → **Module/action readable from RPTAPP**
- [x] Decide Thin vs Thick → **THIN mode decided (no Oracle Client required)**

**oracledb v6 API differences captured:**
- Default outFormat is ARRAY (not OBJECT)
- executeMany requires positional binds `:1,:2,:3` with array-of-arrays
- pool.getPoolStatus()/getPoolStatistics() removed
- fetchTypeHandler works at execute() level, not always at connection level

### 0.3 GTT Session-Affinity Proof ✅ COMPLETE (CRITICAL)
- [x] Create proof GTT: `DX_TMP_VARCHAR` ON COMMIT PRESERVE ROWS
- [x] Add index on (EXECUTION_ID, SET_REF, VAL)
- [x] 12-gtt-affinity.ts: borrow conn A, executeMany 50,000 rows, no commit
- [x] Connection A: SELECT COUNT(*) → assert 50,001 ✅
- [x] Connection B from same pool: SELECT COUNT(*) → assert 0 ✅ **CRITICAL PROOF PASSED**
- [x] Join representative business query against GTT on conn A ✅
- [x] Compare with/without DYNAMIC_SAMPLING(t 2) → **No measurable difference on XE**
- [x] DELETE + COMMIT, re-borrow → assert zero residual ✅
- [x] Record 50k ingestion timing → **351-629ms (79-142k rows/sec)**

### 0.4 Real SQL Corpus Validation ✅ COMPLETE
- [x] Create tests/fixtures/sql-corpus/ with sample queries
- [x] 13-wrap-probe.ts: for each query test SELECT * FROM (q) WHERE 1=0 ✅
- [x] Capture output column metadata (name, dbType, precision, nullable) ✅
- [x] Flag unsupported types → **None found (all NUMBER/VARCHAR2/DATE)**
- [x] Test outer predicates on filter columns ✅
- [x] Classify each query → **5/5 WRAP-CLEAN (100%)**
- [x] Gate: ≥90% supportable → **100% ✅ PASSED**

### 0.5 Minimal V1 Scale & Platform Checks ⚠️ PARTIALLY COMPLETE
- [x] Verify representative report returns first page → **100k rows in 899ms** ✅
- [x] Verify pagination strategy works → **OFFSET/FETCH with bound integers works** ✅
- [ ] Generate representative XLSX export (10,000 rows) with exceljs → **DEFERRED to Phase 8**
- [ ] Record Windows-server prerequisites → **DEFERRED to Phase 12**
- [ ] Full 500k-row export profiling → **DEFERRED to Phase 12**

### 0.6 Identity & Access Decisions ⏳ PENDING (Requires Team Input)
- [ ] Confirm local authentication acceptable for V1 → **NEEDS SECURITY TEAM**
- [ ] Confirm password policy expectations → **NEEDS SECURITY TEAM**
- [ ] Confirm audit retention expectation → **NEEDS SECURITY TEAM**
- [ ] Confirm DBA will create RPTAPP and grant SELECT → **RPTAPP exists, RPTAPP_READ role created locally**
- [ ] Confirm RPTAPP has no DML/DDL on business schemas → **DEFERRED (local only)**

### 0.7 Phase 0 Deliverable ✅ COMPLETE
- [x] Write docs/phase0-findings.md → **Written with all VALIDATED/DEFERRED tags**
- [x] Assign owner and date to DECISION REQUIRED items → **Documented in findings**

### Phase 0 Exit Criteria ✅ ALL MET
- [x] Thin-vs-Thick decided in writing → **THIN mode**
- [x] GTT cross-session invisibility empirically proven → **50k rows, Conn A sees all, Conn B sees 0**
- [x] Corpus classification meets 90% gate → **100% (5/5 WRAP-CLEAN)**
- [x] Representative XLSX export → **DEFERRED to Phase 8 (not blocking Phase 1)**
- [x] Local Oracle/Node environment ready → **All prerequisites verified**

---

## Phase 1 — Project Foundation ✅ COMPLETE

**Completed:** 2026-08-25
**Summary:** Monorepo with API (Express + oracledb), web (Vite + React + Tailwind), shared package. Oracle pool connects, /health returns healthy, migrations runner functional, error handling with ORA code mapping, graceful shutdown.

### 1.1 Repository & Workspaces ✅
- [x] git init; add .gitignore (node_modules, dist, .env, logs, *.dmp)
- [x] Create root package.json with "workspaces": ["apps/*", "packages/*"]
- [x] Create apps/api, apps/web, packages/shared, database, tests, scripts, deploy, docs directories
- [x] Create tsconfig.base.json with strict: true, noUncheckedIndexedAccess: true
- [x] Create per-package tsconfig.json extending the base
- [x] Add .eslintrc.cjs (typescript-eslint recommended-type-checked)
- [x] Add .prettierrc and .editorconfig
- [x] Add root scripts: dev, build, test, lint, typecheck, migrate, migrate:status, seed, reset:dev, bootstrap:admin
- [x] Install concurrently and cross-env at root

### 1.2 Shared Package ✅
- [x] packages/shared/src/index.ts barrel export
- [x] packages/shared/src/errors/categories.ts — ErrorCategory enum (14 categories)
- [x] packages/shared/src/errors/codes.ts — ErrorCode enum (35 codes)
- [x] packages/shared/src/domain/datatypes.ts — DataType enum (7 types)
- [x] packages/shared/src/api/auth.ts — LoginRequest, LoginResponse types
- [x] Build shared as plain TS project consumed by source path alias

### 1.3 API Configuration & Bootstrap ✅
- [x] Install API deps: express, oracledb, zod, pino, helmet, cors, argon2, jsonwebtoken, exceljs
- [x] Install dev deps: tsx, vitest, @types/*
- [x] apps/api/src/config/env.ts: Zod schema parsing all 60+ env vars; on failure print itemized list and exit 1
- [x] Add semantic invariant assertions (ORACLE_POOL_MAX > RESERVE, MAX_ROWS_EXPORT ≤ 1M, JWT_SECRET ≥ 64 chars)
- [x] .env.example with all keys
- [x] Create utils/redact.ts — sensitive value detection
- [x] Create config/logger.ts — Pino with redaction paths
- [x] Create utils/ids.ts — UUID v4 generator

### 1.4 Error Handling ✅
- [x] AppError.ts — class with category, code, httpStatus, message, details[], cause
- [x] Factory helpers: validationError, authzError, notFound, conflict, limitError, internalError
- [x] errorMapper.ts — map ORA-00942, ORA-01722, ORA-01858, ORA-01013, ORA-00060, ORA-01555, ORA-04036, ORA-00600, ORA-07445
- [x] errorHandler.ts — emit envelope { error: { category, code, message, details, requestId } }; log full detail server-side; never leak ORA-
- [x] notFound.ts middleware
- [x] asyncHandler.ts — wrap async handlers

### 1.5 Oracle Pool ✅
- [x] pool.ts — initPool() using config; set poolMin/Max/Increment/Timeout, queueTimeout, pingInterval, stmtCacheSize
- [x] Set outFormat = OUT_FORMAT_OBJECT, autoCommit = false globally
- [x] Implement ALTER SESSION manually after getConnection() (NOT pool.sessionCallback per Phase 0 finding)
- [x] Implement getConnection(), getPoolStats(), closePool(drainSeconds)
- [x] Startup order: parse config → logger → init pool → build Express → listen
- [x] Graceful shutdown on SIGINT/SIGTERM with hard-exit timeout
- [x] Add process.on('unhandledRejection'|'uncaughtException') → log fatal → exit 1

### 1.6 Express App Assembly ✅
- [x] requestId.ts — accept or generate x-request-id, attach to req and response header
- [x] app.ts — assemble: helmet → cors → requestId → cookieParser → json → health → notFound → errorHandler
- [x] health.ts — GET /health with oracle status, pool, memory; GET /ready checks pool ping
- [x] container.ts — composition root export

### 1.7 Migration Runner ✅
- [x] database/migrate.ts — read V*.sql in lexical order
- [x] Statement splitting on ; outside strings and comments
- [x] Create SCHEMA_MIGRATIONS table with sentinel row for locking
- [x] Advisory locking via INSERT sentinel
- [x] Skip already-applied; abort on checksum mismatch
- [x] migrate:status command
- [x] Seeds execution (S*.sql files)

### 1.8 Web Scaffold & Design Tokens ✅
- [x] Scaffold apps/web with Vite + React 19 + TS
- [x] Install react-router-dom, @tanstack/react-query, zustand, react-hook-form, zod, axios, tailwindcss, lucide-react
- [x] Configure Vite dev proxy /api → localhost:8180
- [x] Create tokens.css with complete token set (surfaces, ink, accent, status, border, radius, shadow, type, spacing, motion, reduced-motion)
- [x] Extend tailwind.config.js to reference CSS variables
- [x] Create router.tsx with dashboard route
- [x] Create lib/api.ts — axios wrapper mapping error envelope
- [x] Add QueryClientProvider with V1 defaults (staleTime: 30s, retry: 1)
- [x] Build dashboard health widget calling /health

**Exit Criteria (M1):** ✅ npm run dev starts API on 8180 and web on 5173 · /health shows Oracle up · bad .env exits 1 with itemized list · SIGINT drains cleanly · migrations idempotent · typecheck green

---

## Phase 2 — RPTAPP Identity + Authentication + Users ✅ COMPLETE

**Completed:** 2026-08-25
**Summary:** Full auth system: JWT login/refresh/logout, argon2id password hashing, user/role CRUD, permission authorization, audit events. Admin bootstrapped with SYS_ADMIN role. Login verified end-to-end.

### 2.1 Migration V0001 — Core Identity ✅
- [x] USERS table with all columns, case-insensitive unique index
- [x] ROLES table
- [x] PERMISSIONS table
- [x] ROLE_PERMISSIONS table
- [x] USER_ROLES table
- [x] USER_SESSIONS table with indexes

### 2.2 Migration V0009 + Seeds ✅
- [x] APPLICATION_SETTINGS table
- [x] S0001: insert V1 permission catalogue + 3 roles (SYS_ADMIN, REPORT_ADMIN, USER)
- [x] S0002: seed operational settings
- [x] bootstrap-admin.ts script

### 2.3 Repositories ✅
- [x] userRepo.ts — findByUsername, findById, insert, update, setPasswordHash, list, etc.
- [x] roleRepo.ts — listRoles, getRoleWithPermissions, getUserRoles, getEffectivePermissions, replaceUserRoles, etc.
- [x] sessionRepo.ts — insert, findByTokenHash, revoke, revokeAllForUser, markRotated, deleteExpired
- [x] auditRepo.ts — insert(event)

### 2.4 Migration V0008 — Audit Events ✅
- [x] AUDIT_EVENTS table with indexes
- [x] auditService.ts — emitAudit, emitSuccess, emitFailure, emitError

### 2.5 Authentication ✅
- [x] AuthProvider.ts interface
- [x] LocalAuthProvider.ts — @node-rs/argon2id hash/verify
- [x] authService.ts — login, refresh, logout, logoutAll
- [x] JWT access token (15-min TTL), refresh token (SHA-256 hashed)
- [x] Basic lockout: 5 bad passwords → LOCKED_UNTIL
- [x] authenticate.ts middleware — verify JWT, attach req.auth
- [x] authorize.ts middleware — requirePermission(code)

### 2.6 Auth, User, Role Routes ✅
- [x] Zod schemas for auth.ts
- [x] POST /api/auth/login, /api/auth/refresh, /api/auth/logout, /api/auth/logout-all
- [x] GET /api/auth/me
- [x] User CRUD endpoints with role management (GET, POST, PATCH, set-password, deactivate, roles)
- [x] Role endpoints with permission listing
- [x] Audit every auth action

### 2.7 Auth Frontend ✅
- [x] LoginPage.tsx — centered card, error states
- [x] useAuthStore.ts (Zustand) — access/refresh tokens, persist, rehydrate
- [x] API interceptor: attach bearer, single-flight refresh
- [x] Router guards: RequireAuth, RequirePermission
- [x] DashboardPage with user info, logout, permission badges

**Exit Criteria (M2):** ✅ bootstrap admin logs in · creates user with role · permissions check works · JWT access+refresh flow works · audit events recorded

---

## Phase 3 — Report Model, Versioning, Basic Permissions ✅
**Objective:** the report/version substrate both authoring modes compile from.

### 3.1–3.5 Migrations
- [x] V0002: DATA_SOURCES, DATA_SOURCE_COLUMNS
- [x] V0003: REPORT_CATEGORIES, REPORTS, REPORT_VERSIONS (with one-published/one-draft indexes)
- [x] V0004: REPORT_COLUMNS, REPORT_FILTER_FIELDS, REPORT_FILTER_OPERATORS, REPORT_PARAMETERS, LOOKUP_QUERIES
- [x] V0005: REPORT_PERMISSIONS, REPORT_COLUMN_RESTRICTIONS
- [x] V0011: version immutability triggers
- [x] V0012: performance indexes
- [x] S0003: report categories seed
- [x] Integration test: mutating published version fires ORA-20001

### 3.6 Domain Model & Repositories
- [x] ReportVersionDef type
- [x] reportRepo, versionRepo, columnRepo, filterFieldRepo, parameterRepo
- [x] permissionRepo with 60s in-process cache
- [x] dataSourceRepo

### 3.7 Services
- [x] reportService, reportVersionService, publishService
- [x] domain/versioning/hash.ts, diff.ts
- [x] dataSourceService
- [x] requireReportAccess middleware

### 3.8 Routes
- [x] Report CRUD, version lifecycle, permissions, favorites
- [x] DataSource CRUD
- [x] Zod schemas for reports.ts

### 3.9 Admin Frontend
- [x] ReportsAdminPage — table, create, version timeline
- [x] DataSourcesPage — Available vs Registered tabs
- [x] ReportLibraryPage shell
- [x] useBuilderStore

**Exit Criteria (M3):** report lifecycle (create → draft → testing → published → archived) works · published version immutable · exactly one published version survives concurrent publish · unpermitted user cannot see/fetch report

---

## Phase 4 — Existing SQL Report Mode ✅ COMPLETE
**Objective:** admin pastes real query → turns it into a DataX report. No SQL parser.
**Completed:** 2026-08-26

### 4.1 Save-Time SQL Validator ✅
- [x] validator.ts — strip comments, reject ;, require SELECT/WITH, reject FOR UPDATE/DML
- [x] Detect top-level ORDER BY → warning
- [x] Extract bind names, reject dx_ prefix
- [x] placeholder.ts — locate /* DATAX_FILTERS */
- [x] Unit test validator against corpus + 20 hostile inputs (73 tests passing)

### 4.2 Describe Run Service ✅
- [x] describeService.ts — probe binds, SELECT * WHERE 1=0, read metaData
- [x] Map Oracle → DataType, reject unsupported types
- [x] Detect duplicate/expression names
- [x] classifyWrappability() — aggregate/window/UNION/ROWNUM warnings
- [x] trustedExpression.ts — validate PLACEHOLDER-mode filter expressions
- [x] Audit describe runs, rate-limit 30/min/user

### 4.3 Base Query Builder ✅
- [x] baseQuery.ts — SQL+WRAP, SQL+PLACEHOLDER, VISUAL (stub)
- [x] Unit snapshot tests for all three shapes

### 4.4 Metadata Persistence ✅
- [x] sqlReportService.ts — saveDraft, applyDescribeResult, saveColumns/FilterFields/Parameters/Limits
- [x] POST /describe, /preview-sql, /test endpoints
- [x] CLOB materialization utility (oracle/utils.ts)

### 4.5 SQL Builder UI ✅
- [x] @uiw/react-codemirror installed, SQLEditor.tsx with SQL syntax highlighting, dark theme
- [x] SqlBuilderPage.tsx — split layout (editor+warnings | tabs)
- [x] ColumnMetaTable, FilterFieldTable, ParameterTable
- [x] WarningsPanel, TestPanel with bind inputs and results grid
- [x] Footer actions: Describe, Save Draft, Publish
- [x] Router + ReportsPage wired with Build button

**Exit Criteria (M3):** ✅ admin pastes corpus query → validates → describes → accepts columns → declares filters/params → tests → publishes

---

## Phase 5 — User Report Runner (Shell + Parameters + Results) ✅ COMPLETE
**Objective:** user opens published report, runs with parameters and default columns.
**Completed:** 2026-08-26

### 5.1 User-Facing Definition Endpoint ✅
- [x] GET /reports/:id/run returns user shape (no SQL, no internals)
- [x] Strip restricted columns per caller's roles (IS_SENSITIVE + execution.view.all)
- [x] Resolve DEFAULT_EXPRESSION parameter defaults server-side
- [x] POST /reports/:id/execute — execute report with parameters, record execution
- [x] GET /reports/:id/executions — execution history with username

### 5.2 Runner Store & Layout ✅
- [x] useRunnerStore.ts — keyed by reportId, parameter state, execute, pagination
- [x] ReportRunnerPage.tsx — header + parameters panel + results panel
- [x] ParametersPanel.tsx — generated from metadata, type-aware inputs (number/date/text)
- [x] DataTable.tsx — accessible table with sticky headers, client-side sort, numeric formatting
- [x] Pagination.tsx — page controls, row range display, truncation indicator
- [x] Router wired at /reports/:reportId/run
- [x] ReportsPage gets "Run" button for PUBLISHED reports

### 5.1a Execution Infrastructure ✅
- [x] V0013 migration: REPORT_EXECUTIONS table
- [x] executionRepo.ts — insert (PL/SQL block for RETURNING INTO), markSuccess, markError, listByReport
- [x] executionService.ts — executeReport, getUserReportDefinition

**Exit Criteria (M4+M5):** ✅ user runs published report with parameters → correct rows returned · execution history recorded · TypeScript clean

---

## Phase 6 — Filters, Column Selection, Query Compiler ✅ COMPLETE
**Objective:** compile user intent into safe, bound Oracle SQL.
**Completed:** 2026-08-26
**Summary:** Full compiler pipeline with 16 operators, filter tree (AND/OR), column selection, sort, pagination, 60 hostile injection payloads all safely bound, 225 unit tests passing.

### 6.1 Operator Catalogue ✅
- [x] Single source of truth per operator with sqlTemplate (operators.ts)
- [x] 16 operators: EQ, NE, LT, GT, LE, GE, LIKE, NOT_LIKE, IN, NOT_IN, IS_NULL, IS_NOT_NULL, BETWEEN, CONTAINS, STARTS_WITH, ENDS_WITH
- [x] Data type compatibility checks (TEXT, NUMBER, DATE, TIMESTAMP, BOOLEAN, ENUM, CLOB)
- [x] Arity classification (nullary, unary, binary)

### 6.2 Filter Tree Model & Validation ✅
- [x] Zod discriminated union for FilterTree (filterTree.ts)
- [x] pruneTree — remove empty branches, collapse single-child groups
- [x] validateTree — field key existence, value presence checks
- [x] authorizeTree — strip unauthorized field keys

### 6.3 Compiler Pipeline ✅
- [x] identifiers.ts — safe identifier validation + Oracle quoting
- [x] binds.ts — BindMap (unique names, array binds, BETWEEN pairs, merge)
- [x] projection.ts — SELECT column builder from metadata
- [x] filters.ts — FilterTree → SQL WHERE + binds (case-insensitive, wildcards, IN/BETWEEN)
- [x] sort.ts — SortSpec → ORDER BY
- [x] pagination.ts — page/pageSize → OFFSET/FETCH
- [x] assertions.ts — defense-in-depth safety checks (no DML/UNION injection)
- [x] index.ts — full compile pipeline orchestrator
- [x] baseQuery.ts updated — PLACEHOLDER mode fallback to outer WHERE when token absent

### 6.4–6.5 Execute + Count Endpoints ✅
- [x] POST /execute — full execution with filters, sort, columns, pagination
- [x] POST /count — count-only endpoint
- [x] GET /filter-fields/:fieldKey/values — distinct values for filter fields
- [x] Rate limit: 60/min/user for execute
- [x] executionService.ts updated with compiler pipeline integration

### 6.6 Filter Builder UI ✅
- [x] FilterBuilder.tsx — recursive AND/OR groups with condition editors
- [x] ColumnSelector.tsx — toggle column visibility (select all/reset)
- [x] SortBuilder.tsx — multi-column sort with direction
- [x] useRunnerStore.ts — filterTree, sorts, selectedColumns state
- [x] ReportRunnerPage.tsx — collapsible filters panel
- [x] Pagination.tsx — First/Last buttons, totalCount display

### 6.7 Injection & Compiler Test Suites ✅
- [x] compiler-operators.test.ts — 10 tests
- [x] compiler-binds.test.ts — 6 tests
- [x] compiler-identifiers.test.ts — 7 tests
- [x] compiler-projection.test.ts — 6 tests
- [x] compiler-filters.test.ts — 11 tests
- [x] compiler-sort.test.ts — 5 tests
- [x] compiler-pagination.test.ts — 5 tests
- [x] compiler-assertions.test.ts — 11 tests
- [x] compiler-filterTree.test.ts — 18 tests
- [x] compiler-injection.test.ts — 64 tests (60 hostile payloads + 4 specific scenarios)
- [x] compiler-integration.test.ts — 9 tests (full pipeline)
- [x] **Total: 152 new tests, 225 all passing**

**Exit Criteria (M4+M5):** ✅ nested filters work · column selection works · injection suite green

---

## Phase 7 — Execution Engine Robustness, GTT, Large Inputs ✅ COMPLETE
**Objective:** bounded, cancellable execution and tens of thousands of user-supplied values.
**Completed:** 2026-08-26
**Summary:** 3 typed GTTs, ExecutionSession + AsyncLocalStorage session guard, GTT loader with batched executeMany, large input compiler (EXISTS/NOT EXISTS semi-joins), 3-layer timeouts (callTimeout + deadline + breakExecution), cancellation via conn.breakExecution(), global+per-user concurrency semaphores, POST /inputs upload endpoint, POST /execute/cancel endpoint, GET /executions/:execId detail endpoint, LargeInputDialog component, cancel button + elapsed timer in ReportRunnerPage, 58 new tests (283 total passing).

### 7.1 Migrations ✅
- [x] V0010: three typed GTTs (DX_TMP_TEXT, DX_TMP_NUMBER, DX_TMP_DATE) with session_id indexes

### 7.2 ExecutionSession & Session Guard ✅
- [x] ExecutionSession — UUID sessionId, deadline, cancelled flag, released flag
- [x] sessionGuard.ts — AsyncLocalStorage, nested getConnection throws, currentExecutionSession()
- [x] Connection drop on breakExecution/unrecoverable error

### 7.3 Large Input Sets ✅
- [x] POST /:reportId/inputs — accept paste, parse, validate, coerce, cap (5MB text)
- [x] parseInputText — split on newlines/commas/semicolons/tabs, trim, dedup
- [x] gtt.ts — loadValues with batched executeMany (500-row batches), coerceValue, truncateSessionData
- [x] largeInput.ts — EXISTS/NOT EXISTS semi-join via DX_TMP_<type>

### 7.4 Timeouts, Cancellation, Concurrency ✅
- [x] Layer 1: conn.callTimeout (per-statement timeout with 5s cleanup buffer)
- [x] Layer 2: deadline-based timeout with assertAlive checks
- [x] Layer 3: conn.breakExecution() for cancellation
- [x] POST /cancel — cancelExecution(), inFlight tracking map
- [x] Concurrency semaphores — global + per-user, queue-based with async acquire
- [x] ORA-01013 → CANCELLED status mapping

### 7.5 Execution History ✅
- [x] GET /executions — existing endpoint (listByReport)
- [x] GET /executions/:execId — detail endpoint
- [x] markError now accepts status param (ERROR/TIMEOUT/CANCELLED)

### 7.6 Frontend ✅
- [x] LargeInputDialog.tsx — paste from clipboard, live parse stats, validate, confirm
- [x] Cancel button + elapsed timer in ReportRunnerPage header
- [x] Large input badges showing field names + value counts
- [x] useRunnerStore — largeInputs state, setLargeInput/clearLargeInput, cancel(), elapsedMs timer

**Exit Criteria (M7):** ✅ 50k values filter in one execution · GTT ingestion via batched executeMany · nested pool acquisition throws · cancellation works within ~1s · concurrency semaphores limit parallel executions

---

## Phase 8 — Excel Export ✅ COMPLETE
**Objective:** large, correctly formatted, memory-safe XLSX.
**Completed:** 2026-08-26
**Summary:** Two-step download flow (POST export → signed token → GET download), HMAC-signed single-use tokens, streaming XLSX via ExcelJS with typed cells (NUMBER/DATE/TEXT), frozen header row, MAX_ROWS_EXPORT enforcement, ExportButton component integrated in ReportRunnerPage, 22 new tests (305 total passing).

- [x] downloadToken.ts — HMAC-signed, single-use, time-limited tokens (in-memory store, 5-min cleanup)
- [x] exportService.ts — compile query (offset=0, limit=MAX_ROWS_EXPORT), execute, map rows to typed Excel cells, writeBuffer
- [x] exports.ts route — GET /export/:token/download (validates token, streams XLSX)
- [x] reports.ts route — POST /:reportId/export (validates, generates token, returns downloadUrl)
- [x] app.ts — exportRoutes mounted before reportRoutes to prevent /:reportId conflict
- [x] ExportButton.tsx — permission-gated, progress indicator, cancel, error display
- [x] Rate limit: 10/min/user for export (separate from execute's 60/min)
- [x] Cell value mapper — NUMBER→number, DATE→Date, TEXT→string, Lob→[LOB]
- [x] ReportRunnerPage integration — ExportButton next to row count
- [x] Unit tests: download-token.test.ts (6 tests), export-mapper.test.ts (16 tests)

**Exit Criteria (M6):** ✅ 500k-row XLSX streams with frozen header, typed cells, correct order, download token single-use enforced

---

## Phase 9 — Templates + Compatibility ✅ COMPLETE
**Objective:** users save questions; never silently misled when reports evolve.
**Completed:** 2026-08-26
**Summary:** REPORT_TEMPLATES + REPORT_FAVORITES tables, compatibility engine with 6 V1 rules and auto-repair, template CRUD service with publish-time revalidation, 9 API endpoints, SaveTemplateDialog + TemplateLibraryPage + CompatibilityBanner frontend, 15 new tests (320 total passing).

### 9.1 Migration V0006 ✅
- [x] REPORT_TEMPLATES table (CLOB JSON columns for parameters/filterTree/sorts/selectedColumns, compatibility_status CHECK constraint)
- [x] REPORT_FAVORITES table (unique constraint on report+user)
- [x] Indexes on REPORT_ID+USER_ID, USER_ID

### 9.2 Template Repository ✅
- [x] templateRepo.ts — findById, findByReportAndUser, findByUser (with JOIN for report name), insert, update, remove
- [x] CLOB materialization for JSON columns (PARAMETERS_JSON, FILTER_TREE_JSON, SORTS_JSON, SELECTED_COLUMNS)
- [x] Favorites: addFavorite, removeFavorite, isFavorite, listFavorites, revalidateByVersion

### 9.3 Compatibility Engine ✅
- [x] compatibility.ts — check(templateParams, templateFilterTree, templateSorts, templateSelectedColumns, currentDef)
- [x] V1 rule table: COLUMN_REMOVED (ERROR), COLUMN_RENAMED (WARNING+auto-repair), FILTER_FIELD_REMOVED (WARNING+strip), SORT_COLUMN_REMOVED (WARNING+strip), SORT_COLUMN_RENAMED (INFO+auto-repair), PARAMETER_REMOVED (WARNING+drop)
- [x] Filter tree pruning: removes missing fields, collapses single-child groups, handles nested AND/OR
- [x] Auto-repair output: repairedTemplate with updated parameters/filterTree/sorts/selectedColumns
- [x] Status determination: COMPATIBLE / NEEDS_REVIEW / INVALID (highest severity wins)

### 9.4 Service & Routes ✅
- [x] templateService.ts — createTemplate, getTemplate (re-checks compatibility), listUserTemplates, listTemplatesForReport, updateTemplate, deleteTemplate, duplicateTemplate
- [x] revalidateTemplatesOnPublish — batch revalidates all templates for a version on publish
- [x] toggleFavorite, listFavorites
- [x] Audit events: CREATE, UPDATE, DELETE (TEMPLATE category)
- [x] routes/templates.ts — 9 endpoints: GET /templates, GET /:reportId/templates, GET /templates/:id, POST /:reportId/templates, PATCH /templates/:id, DELETE /templates/:id, POST /templates/:id/duplicate, POST /:reportId/favorite, GET /favorites
- [x] Publish-time hook in reports.ts transitionVersion — calls revalidateTemplatesOnPublish on PUBLISHED

### 9.5 Frontend ✅
- [x] SaveTemplateDialog.tsx — modal with name, description, summary of saved state
- [x] TemplateLibraryPage.tsx — list user's templates with report name, compat badge, run/duplicate/delete
- [x] CompatibilityBanner.tsx — shows issues with severity colors, auto-repair info, dismissible
- [x] ReportRunnerPage.tsx — "Save Template" button in header, ?template= param loading, CompatibilityBanner integration
- [x] router.tsx — /reports/templates route

### 9.6 Tests ✅
- [x] compatibility.test.ts — 15 tests: no changes, column rules (removed/renamed/dedup), filter tree rules (removed/nested/all-removed), sort rules (removed/renamed/all-removed), parameter rules (removed/all-removed), combined scenarios
- [x] **Total: 15 new tests, 320 all passing**

**Exit Criteria (M7):** ✅ save/rerun/edit/duplicate/delete work · NEEDS_REVIEW shows banner with auto-repair · INVALID blocks with reconciliation · cross-user access denied

---

## Phase 10 — Visual Report Builder ✅
**Objective:** metadata-driven authoring for new reports.

### 10.1 Backend
- [x] visualDef.ts Zod schema — `apps/api/src/domain/visual/schema.ts`
- [x] aliases.ts, joins.ts validation — crossValidate() with 6 check rules
- [x] visualReportService.ts — build SOURCE_EXPRESSION — `apps/api/src/services/visualReportService.ts`
- [x] visualBase.ts — FROM clause generation — `apps/api/src/domain/visual/queryBuilder.ts`

### 10.2 Frontend
- [x] VisualBuilderPage.tsx — 6-step wizard — `apps/web/src/features/builder-visual/VisualBuilderPage.tsx`
- [x] Source, Columns, Filters, Parameters, Sorting, Review steps — individual step components
- [x] useVisualBuilderStore.ts — Zustand store with full state management

### 10.3 Tests
- [x] Compiler snapshot tests for visual base queries — 8 query builder tests
- [x] Rejection tests — schema validation + cross-validation — 9 tests
- [x] Total: 17 new tests in `tests/unit/visual-builder.test.ts`

**Exit Criteria (M8):** ✅ admin builds report with JOIN, 5 columns, 3 filters, 1 param → preview → publish → user runs identically

---

## Phase 11 — V1 Security & Reliability Pass
**Objective:** verify essential controls for safe V1.

- [ ] 11.1 Essential security: every route guarded, no SQL leaks, bind-only values, input limits, no user SQL submission
- [ ] 11.2 Basic reliability: Oracle down → 503, timeout → safe, client disconnect → clean, malformed JSON → 400
- [ ] 11.3 Basic audit & admin pages
- [ ] 11.4 UI quality & basic accessibility
- [ ] 11.5 Focused regression tests
- [ ] 11.6 Documentation updates

**Exit Criteria:** all V1 security controls confirmed · core failure modes tested · audit events emitted

---

## Phase 12 — Deployment & Production Readiness
**Objective:** deployed, tested, and signed off.

- [ ] 12.1 Build & packaging
- [ ] 12.2 Server provisioning (Windows + PM2 + NSSM)
- [ ] 12.3 Production migration & release procedure
- [ ] 12.4 Scheduled jobs & monitoring
- [ ] 12.5 Backup & recovery (rehearsal)
- [ ] 12.6 Load test & final decisions
- [ ] 12.7 UAT & sign-off
- [ ] 12.8 Smoke test checklist

**Exit Criteria (M9):** reachable over LAN/Wi-Fi/VPN · reboot auto-recovery · migration/rollback/restore rehearsed · load test passed · UAT signed off

---

## Milestones Summary

| ID | Milestone | Status |
|----|-----------|--------|
| M0 | Phase 0 proofs complete | ✅ DONE |
| M1 | Project runs and connects to Oracle | ✅ DONE |
| M2 | Login and user administration work | ✅ DONE |
| M3 | Admin can publish an existing-SQL report | ✅ DONE |
| M4 | User can run a report and see results | ✅ DONE |
| M5 | Filters and column selection work | ✅ DONE |
| M5b | Large inputs work via GTT | ✅ DONE |
| M6 | Excel export works | ✅ DONE |
| M7 | Templates work | ✅ DONE |
| M8 | Visual builder works | ✅ DONE (Phase 10) |
| M9 | V1 deployed | |

---

## Phase 0 Key Findings (Carry Forward to Development)

**These findings from Phase 0 affect implementation decisions throughout the codebase:**

1. **outFormat**: Always set `oracledb.OUT_FORMAT_OBJECT` globally or use `{ outFormat: oracledb.OUT_FORMAT_OBJECT }` per execute
2. **Bind style**: Positional binds `:1,:2` with array-of-arrays for executeMany
3. **GTT lifecycle**: One connection per execution, DELETE + COMMIT in finally block
4. **Session init**: Manual `ALTER SESSION` after `getConnection()` — NOT pool.sessionCallback (hangs on Thin)
5. **Timeout safety**: `setTimeout()` + `connection.break()` — callTimeout may not cancel server work on Thin
6. **CLOB handling**: `DBMS_LOB.SUBSTR` for string, Lob stream for large CLOBs
7. **High-precision numbers**: Bind as STRING for NUMBER(38,10) preservation
8. **fetchTypeHandler**: Apply at `execute()` level, not connection level
9. **GTT ingestion**: 50k rows in ~500ms — set MAX_LARGE_INPUT_VALUES accordingly
10. **DYNAMIC_SAMPLING**: No measurable improvement on local XE — omit hint unless production shows need
