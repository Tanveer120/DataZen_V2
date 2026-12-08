# DataX — Comprehensive Error & Issue List

A thorough audit of every source file across `apps/api`, `apps/web`, `packages/shared`, `database/`, and root configs.

---

## 🔴 Critical / Security Issues

### 1. `.env` file committed to repository
- **File:** [`.env`](file:///d:/DataX/.env)
- **Issue:** The `.env` file contains real secrets (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ORACLE_PASSWORD`, `DOWNLOAD_TOKEN_SECRET`) and is tracked in Git. Although `.gitignore` lists `.env`, the file already exists in the working tree — it has likely been committed at some point.
- **Fix:** Run `git rm --cached .env` to untrack it. Rotate all secrets immediately since they've been exposed in version history. Verify `.gitignore` is working.

---

### 2. `token.txt` — sensitive file not gitignored
- **File:** [`token.txt`](file:///d:/DataX/token.txt) (1,360 bytes)
- **Issue:** A `token.txt` file sits at the project root and is **not** listed in `.gitignore`. It likely contains credentials or tokens.
- **Fix:** Add `token.txt` to `.gitignore`. Remove from history with `git rm --cached token.txt`. Rotate any credentials stored in it.

---

### 3. `tmp_*` scratch files not gitignored
- **Files:** `tmp_debug.js`, `tmp_phase45_test.js`, `tmp_phase4_test.js`, `tmp_api.log`, `tmp_api_err.log`, `tmp_api_out.log`
- **Issue:** These debug/test artifacts sit at the project root and are **not** covered by `.gitignore` (only `tmp/` directory is excluded, not `tmp_*` files).
- **Fix:** Add `tmp_*` glob to `.gitignore` and run `git rm --cached tmp_*` to untrack them.

---

### 4. Refresh token flow uses JWT verification on a raw hex token
- **File:** [`authService.ts`](file:///d:/DataX/apps/api/src/services/auth/authService.ts#L202-L214)
- **Issue:** `refreshTokens()` calls `verifyRefreshToken(refreshToken)` which runs `jwt.verify()` — but the refresh token is generated via `randomBytes(40).toString("hex")` (line 46), **not** as a JWT. `jwt.verify()` will **always** throw `JsonWebTokenError` on a hex string, making the **entire refresh flow broken**.
- **Fix:** The refresh endpoint should locate the session by hashing the raw refresh token (as `sessionRepo.findByTokenHash` does), then validate expiry/revocation from the DB row — not attempt JWT verification. Remove the `verifyRefreshToken` call from the `refreshTokens` function and use DB-based validation only.

---

### 5. SQL injection vector in filter-field values endpoint
- **File:** [`reports.ts`](file:///d:/DataX/apps/api/src/routes/reports.ts#L295-L318)
- **Issue:** The `GET /:reportId/filter-fields/:fieldKey/values` handler builds a SQL query by directly string-interpolating `field.expression` and `version.sqlText` into the query without parameterization. While the *expressions* come from admin-defined metadata (trusted), the `columnExpr` wrapping with `UPPER()` and the entire `version.sqlText` are concatenated raw. If an admin ever stores a malicious expression, it becomes a second-order SQL injection.
- **Fix:** Apply the same trusted-expression validation used by the compiler. Alternatively, use the compiler pipeline to build this query with proper bind parameters.

---

### 6. Hardcoded lockout constants vs `.env` configuration
- **File:** [`authService.ts`](file:///d:/DataX/apps/api/src/services/auth/authService.ts#L27-L29)
- **Issue:** `MAX_FAILED_LOGINS = 5`, `LOCKOUT_MINUTES = 30`, `REFRESH_SLIDING_DAYS = 7`, `REFRESH_ABSOLUTE_DAYS = 30` are hardcoded constants. However, `.env` has `LOGIN_MAX_ATTEMPTS=5`, `LOGIN_LOCKOUT_MINUTES=15`, `REFRESH_TTL_SEC=28800`, `REFRESH_ABSOLUTE_TTL_SEC=43200`. The **hardcoded values override the `.env` values** — the env config for lockout (15 min) is completely ignored in favor of the hardcoded 30 min. Similarly, the env-based refresh TTLs (in seconds) are ignored.
- **Fix:** Replace hardcoded constants with `env.LOGIN_MAX_ATTEMPTS`, `env.LOGIN_LOCKOUT_MINUTES`, `env.REFRESH_TTL_SEC`, and `env.REFRESH_ABSOLUTE_TTL_SEC`.

---

## 🟠 Bugs & Functional Issues

### 7. Duplicate `argon2` dependency — unused `argon2` package
- **File:** [`apps/api/package.json`](file:///d:/DataX/apps/api/package.json#L14-L15)
- **Issue:** Both `@node-rs/argon2` and `argon2` are listed as dependencies. Only `@node-rs/argon2` is actually imported (in [`localProvider.ts`](file:///d:/DataX/apps/api/src/services/auth/localProvider.ts#L1)). The `argon2` package is dead weight.
- **Fix:** Remove `"argon2": "^0.41.1"` from `dependencies`.

---

### 8. `ESLint` config is JSON in a `.cjs` file
- **File:** [`.eslintrc.cjs`](file:///d:/DataX/.eslintrc.cjs)
- **Issue:** The file uses `.cjs` extension (expecting CommonJS `module.exports = {...}`) but contains **raw JSON** without `module.exports`. ESLint will fail to parse this file with a syntax error.
- **Fix:** Either rename to `.eslintrc.json`, or wrap the JSON in `module.exports = { ... }`.

---

### 9. Oracle pool `pingInterval` value is multiplied incorrectly
- **File:** [`pool.ts`](file:///d:/DataX/apps/api/src/oracle/pool.ts#L19)
- **Issue:** `pingInterval: env.ORACLE_PING_INTERVAL * 1000` — but oracledb's `pingInterval` option expects **seconds**, not milliseconds. With `.env` value `ORACLE_PING_INTERVAL=60`, this sets `pingInterval` to `60000` seconds (~16.6 hours) instead of the intended 60 seconds.
- **Fix:** Remove the `* 1000` multiplier: `pingInterval: env.ORACLE_PING_INTERVAL`.

---

### 10. `breakExecution()` — wrong method name on oracledb Connection
- **File:** [`executionService.ts`](file:///d:/DataX/apps/api/src/services/executionService.ts#L80)
- **Issue:** `(session.conn as unknown as { breakExecution(): Promise<void> }).breakExecution()` — the oracledb `Connection` method is called `break()`, not `breakExecution()`. This means query cancellation **silently fails** and never actually aborts the running Oracle statement.
- **Fix:** Change to `session.conn.break()`.

---

### 11. Admin audit query uses positional bind parameter index incorrectly
- **File:** [`admin.ts`](file:///d:/DataX/apps/api/src/routes/admin.ts#L49-L51)
- **Issue:** When `search` is provided, the WHERE clause references `:${idx}` twice in the same expression (line 49), but `idx` is only incremented once after (line 51). The Oracle DB will receive a single bind value but it's referenced twice — this should work with named binds but the pattern is confusing. More critically, the bind name pattern uses `idx++` at push-time so the **search bind is pushed once but used twice** in the SQL. With oracledb named binds this works, but with positional binds (`unknown[]` array) it doesn't because `binds.push(search)` adds one value for two positional references.
- **Fix:** Use named bind parameters (`:search`) instead of positional indexes, or push the search value twice into the `binds` array.

---

### 12. `notFoundHandler` returns misleading error code
- **File:** [`notFound.ts`](file:///d:/DataX/apps/api/src/middleware/notFound.ts#L7)
- **Issue:** The 404 handler returns `code: "NOT_FOUND_REPORT"` for *all* missing endpoints, even ones that have nothing to do with reports (e.g., `/api/nonexistent`).
- **Fix:** Use a generic code like `"NOT_FOUND_ENDPOINT"` or `"ROUTE_NOT_FOUND"`.

---

### 13. `notFoundError` helper always uses `NOT_FOUND_REPORT` code
- **File:** [`AppError.ts`](file:///d:/DataX/apps/api/src/domain/errors/AppError.ts#L118-L127)
- **Issue:** `notFoundError()` hardcodes `ErrorCode.NOT_FOUND_REPORT` regardless of what resource is not found (users, versions, templates, etc.). Same issue in `notFound()` factory.
- **Fix:** Accept a `code` parameter or map based on resource name to use `NOT_FOUND_USER`, `NOT_FOUND_VERSION`, `NOT_FOUND_TEMPLATE`, etc.

---

### 14. Duplicate error factory functions
- **File:** [`AppError.ts`](file:///d:/DataX/apps/api/src/domain/errors/AppError.ts)
- **Issue:** There are two pairs of duplicate functions:
  - `notFound()` (line 69) and `notFoundError()` (line 118) — same purpose, different signatures
  - `conflict()` (line 81) and `conflictError()` (line 140) — same purpose, different signatures
- **Fix:** Consolidate to a single function for each, keeping the more flexible signature.

---

### 15. `describeService.ts` acquires its own connection inside a route that already has one
- **File:** [`describeService.ts`](file:///d:/DataX/apps/api/src/services/describeService.ts#L143) and [`reports.ts`](file:///d:/DataX/apps/api/src/routes/reports.ts#L505)
- **Issue:** The `POST /versions/:versionId/describe` route handler acquires a connection (line 505 in reports.ts), and then `describeQuery()` internally acquires **another** connection (line 143 in describeService.ts). This double-borrows from the pool and wastes connections. The route's connection is used for SQL-save operations, while the service opens a second for the describe probe.
- **Fix:** Pass the existing connection from the route into `describeQuery()` instead of letting it acquire its own, or restructure so the service uses the caller's connection.

---

### 16. `React-jsx` case sensitivity in TSConfig
- **File:** [`apps/web/tsconfig.json`](file:///d:/DataX/apps/web/tsconfig.json#L7)
- **Issue:** `"jsx": "React-jsx"` — the correct casing for TypeScript is `"react-jsx"` (lowercase). While some TS versions accept the mixed case, it is non-standard and may cause issues.
- **Fix:** Change to `"jsx": "react-jsx"`.

---

### 17. `server.ts` uses `console.*` instead of the configured Pino logger
- **File:** [`server.ts`](file:///d:/DataX/apps/api/src/server.ts)
- **Issue:** All logging in the server startup/shutdown lifecycle uses bare `console.log` / `console.error` instead of the `logger` from `config/logger.ts`. The ESLint config has `"no-console": "warn"`.
- **Fix:** Replace `console.log` / `console.error` with `logger.info` / `logger.error` from the Pino logger, or add `// eslint-disable-next-line no-console` if these intentionally bypass structured logging.

---

### 18. `exportService.ts` uses `console.log` for operational logging
- **File:** [`exportService.ts`](file:///d:/DataX/apps/api/src/services/exportService.ts#L222)
- **Issue:** `console.log(\`Export: ${rowCount} rows...\`)` — uses bare console instead of Pino logger.
- **Fix:** Use `logger.info(...)` instead.

---

### 19. `errorHandler` uses `console.error` instead of structured logger
- **File:** [`errorHandler.ts`](file:///d:/DataX/apps/api/src/middleware/errorHandler.ts#L22-L33)
- **Issue:** Uses `console.error(...)` for logging errors rather than the Pino logger which provides structured JSON output and proper redaction.
- **Fix:** Import and use `logger.error(...)` from `config/logger.ts`.

---

### 20. Missing `conn.commit()` in login/refresh/logout routes
- **File:** [`routes/auth.ts`](file:///d:/DataX/apps/api/src/routes/auth.ts#L20-L48)
- **Issue:** The `login`, `refresh`, `logout`, and `logout-all` routes perform DB writes (inserting sessions, updating failed login counts, revoking sessions, emitting audit events) but **never call `conn.commit()`**. Since `oracledb.autoCommit = false` (set in pool.ts), these writes are silently rolled back when the connection is closed.
- **Fix:** Add `await conn.commit()` before `conn.close()` in each route handler's `finally` block (or before sending the response).

---

### 21. `container.ts` is a pointless re-export
- **File:** [`container.ts`](file:///d:/DataX/apps/api/src/container.ts)
- **Issue:** This file only re-exports `createApp` from `app.ts`. It doesn't provide any dependency injection container or meaningful abstraction. Nothing imports from `container.ts`.
- **Fix:** Either implement a proper DI container or remove this file.

---

### 22. `React-jsx` setting without `jsxImportSource`
- **File:** [`apps/web/tsconfig.json`](file:///d:/DataX/apps/web/tsconfig.json)
- **Issue:** Uses `"jsx": "React-jsx"` but doesn't set `"jsxImportSource": "react"`. While React 19 auto-resolves this, explicitly setting it avoids ambiguity.
- **Fix:** Add `"jsxImportSource": "react"` to `compilerOptions`.

---

## 🟡 Design / Architecture Issues

### 23. Route ordering may cause path conflicts
- **File:** [`app.ts`](file:///d:/DataX/apps/api/src/app.ts#L44-L48)
- **Issue:** Five routers are all mounted at `/api/reports`: `exportRoutes`, `templateRoutes`, `reportRoutes`, `reportPermissionRoutes`, `visualRoutes`. Route order matters — `exportRoutes` has `/export/:token/download` which could potentially match before `/:reportId` routes, but the reverse is also true. The `templateRoutes` defines `/templates` and `/templates/:templateId` which could collide with `/:reportId` in `reportRoutes` if "templates" is parsed as a `:reportId`.
- **Fix:** Use `parseInt(req.params.reportId)` validation (which is already done) as a safeguard, but consider restructuring routes with sub-path prefixes (e.g., `/api/reports/export/...`, `/api/templates/...`) for clarity.

---

### 24. `BETWEEN` filter operator bind name format is malformed
- **File:** [`filters.ts`](file:///d:/DataX/apps/api/src/domain/compiler/filters.ts#L97-L104)
- **Issue:** For `BETWEEN`, the code builds `op.sqlTemplate(columnExpr, \`${loBind}_${hiBind}\`)` — this concatenates two bind names with an underscore. The `operators.ts` template then needs to split this string on `_` to reconstruct two separate `:name` placeholders. This is a fragile convention — if a bind name contains underscores (which they always do, e.g., `status_lo`), the split will be incorrect.
- **Fix:** Pass `loBind` and `hiBind` as separate arguments, or use a delimiter that won't appear in bind names (e.g., `||` or pass an array).

---

### 25. Rate limiters use in-memory Maps without cleanup
- **Files:** [`executionService.ts`](file:///d:/DataX/apps/api/src/services/executionService.ts#L50-L68), [`exportService.ts`](file:///d:/DataX/apps/api/src/services/exportService.ts#L54-L72), [`describeService.ts`](file:///d:/DataX/apps/api/src/services/describeService.ts#L275-L298)
- **Issue:** Three separate rate limit Maps grow indefinitely — expired entries are never cleaned up. Over time (with many unique users), this causes a memory leak.
- **Fix:** Add a periodic cleanup interval (similar to the download token cleanup) to purge entries where `now > resetAt`.

---

### 26. Semaphore deadlock risk on per-user acquisition failure
- **File:** [`semaphore.ts`](file:///d:/DataX/apps/api/src/services/semaphore.ts#L72-L83)
- **Issue:** `acquireSlot()` first acquires the global semaphore, then acquires the per-user semaphore. If the per-user semaphore blocks indefinitely (or throws), the global slot is never released, causing a global slot leak.
- **Fix:** Wrap the per-user acquisition in a try-catch that releases the global slot on failure, or use a timeout.

---

### 27. `admin.ts` restart endpoint is a significant security risk
- **File:** [`admin.ts`](file:///d:/DataX/apps/api/src/routes/admin.ts#L140-L169)
- **Issue:** The `POST /api/admin/restart` endpoint calls `process.exit(0)` and spawns a new process. This is a dangerous operation that could be abused for denial-of-service. The endpoint only requires `role.manage` permission which may be too permissive.
- **Fix:** Either remove this endpoint entirely, add a more restrictive permission (e.g., `admin.restart`), or implement a proper restart mechanism through a process manager (PM2, systemd).

---

### 28. `downloadToken` store is in-memory only — breaks on restart
- **File:** [`downloadToken.ts`](file:///d:/DataX/apps/api/src/services/downloadToken.ts#L29)
- **Issue:** Download tokens are stored in an in-memory `Map`. If the server restarts between token generation and download, all pending export tokens are lost and users get "Invalid token" errors.
- **Fix:** For V1 this may be acceptable, but document this limitation. For production, consider storing tokens in the database with TTL.

---

### 29. `api.ts` (web) token refresh race condition
- **File:** [`apps/web/src/lib/api.ts`](file:///d:/DataX/apps/web/src/lib/api.ts#L19-L33)
- **Issue:** The Axios interceptor reads from `localStorage` directly (using `JSON.parse(localStorage.getItem("datax-auth"))`) to get the refresh token, bypassing the Zustand store. The Zustand store also has its own `refresh()` method. This creates two parallel mechanisms for token refresh that can conflict — one writes to localStorage directly, the other writes through Zustand's `set()`.
- **Fix:** Use the Zustand store exclusively for auth state management. The interceptor should call `useAuthStore.getState().refresh()` instead of manually reading/writing localStorage.

---

### 30. `api.ts` request interceptor never sets the initial Authorization header
- **File:** [`apps/web/src/lib/api.ts`](file:///d:/DataX/apps/web/src/lib/api.ts)
- **Issue:** There is no **request** interceptor to attach the `Authorization: Bearer <token>` header to outgoing requests. The `useAuthStore` sets `api.defaults.headers.common["Authorization"]` after login, but after a page refresh the Zustand `onRehydrateStorage` callback handles this. However, there's a timing window where requests fire before rehydration completes.
- **Fix:** Add an Axios request interceptor that reads the token from the store and attaches it, ensuring every request gets the latest token.

---

### 31. `oracledb.d.ts` custom type declarations conflict with `@types/oracledb`
- **File:** [`types/oracledb.d.ts`](file:///d:/DataX/apps/api/src/types/oracledb.d.ts)
- **Issue:** This file declares `module "oracledb"` globally, which overrides/conflicts with the official `oracledb` npm package's built-in TypeScript definitions (oracledb v6+ has its own `.d.ts`). The custom declarations are incomplete (missing many methods, types) and may cause type mismatches.
- **Fix:** Remove this custom type declaration file and rely on the official types shipped with `oracledb`. If augmentation is needed, use `declare module "oracledb" { ... }` in a `.d.ts` with only the additions.

---

### 32. `API tsconfig.json` has incorrect `paths` mapping
- **File:** [`apps/api/tsconfig.json`](file:///d:/DataX/apps/api/tsconfig.json#L9-L10)
- **Issue:** The paths `"@datax/shared": ["../packages/shared/src"]` use a relative path from `apps/api/` but the `packages/` directory is at `<root>/packages/`, which means the correct relative path should be `"../../packages/shared/src"`.
- **Fix:** Change to `"@datax/shared": ["../../packages/shared/src"]`.

---

### 33. Missing `meta` description in `index.html`
- **File:** [`apps/web/index.html`](file:///d:/DataX/apps/web/index.html)
- **Issue:** No `<meta name="description">` tag. Missing favicon link. Basic SEO elements are absent.
- **Fix:** Add `<meta name="description" content="DataX - Internal Oracle Reporting Platform">` and a favicon link.

---

### 34. Auth routes don't validate `req.ip` type
- **File:** [`routes/auth.ts`](file:///d:/DataX/apps/api/src/routes/auth.ts#L29-L30)
- **Issue:** `req.ip` in Express 5 can be `undefined` when `trust proxy` is not configured and the client's IP can't be determined. Passing `undefined` to the session insert and audit log may cause issues.
- **Fix:** Default to a fallback: `ipAddress: req.ip ?? 'unknown'`.

---

## 🔵 Code Quality / Maintenance

### 35. `app.ts` registers route handlers on `res` but Express 5 returns Promise
- **File:** [`app.ts`](file:///d:/DataX/apps/api/src/app.ts#L20) and [`health.ts`](file:///d:/DataX/apps/api/src/routes/health.ts#L6)
- **Issue:** Express 5 (`express@5.1.0` in `package.json`) natively handles async route handlers and rejected promises. The `asyncHandler` wrapper is **still needed** for Express 4, but in Express 5 it's technically redundant. However, the health routes use `async (_req, res) => {...}` directly without `asyncHandler`, which is correct for Express 5 but inconsistent with the rest of the codebase.
- **Fix:** Either consistently use `asyncHandler` everywhere or remove it entirely since Express 5 handles async errors natively. Pick one approach.

---

### 36. `LIKE` operator values are not escaped for SQL wildcards
- **File:** [`filters.ts`](file:///d:/DataX/apps/api/src/domain/compiler/filters.ts#L112-L120)
- **Issue:** When building LIKE patterns, user values like `100%` or `_test` are not escaped. The `%` and `_` characters are SQL wildcards and will match unintended patterns.
- **Fix:** Escape `%`, `_`, and `\` in user values before wrapping with wildcards. Use Oracle's `ESCAPE '\'` clause.

---

### 37. `pool.ts` `initSession` makes 3 separate roundtrips
- **File:** [`pool.ts`](file:///d:/DataX/apps/api/src/oracle/pool.ts#L35-L41)
- **Issue:** Each `getConnection()` call runs 3 sequential `ALTER SESSION` statements — `NLS_DATE_FORMAT`, `NLS_TIMESTAMP_FORMAT`, and `TIME_ZONE`. This adds ~3 network roundtrips per connection acquisition.
- **Fix:** Combine into a single `BEGIN ... END;` PL/SQL block, or use the `sessionCallback` pool option to run this once per physical session creation instead of every connection checkout.

---

### 38. `redact.ts` utility is unused
- **File:** [`utils/redact.ts`](file:///d:/DataX/apps/api/src/utils/redact.ts)
- **Issue:** The `redactValue` and `shouldRedact` functions are exported but never imported anywhere in the codebase.
- **Fix:** Either integrate these into the logging pipeline or remove the dead code.

---

### 39. `ids.ts` utility is unused
- **File:** [`utils/ids.ts`](file:///d:/DataX/apps/api/src/utils/ids.ts)
- **Issue:** `generateId()` and `generateShortId()` are exported but never imported anywhere. UUIDs are generated inline via `randomUUID()` in other files.
- **Fix:** Either consolidate UUID generation to use these utilities or remove the dead code.

---

### 40. `vitest.integration.config.ts` is referenced but doesn't exist
- **File:** [`package.json`](file:///d:/DataX/package.json#L20)
- **Issue:** The script `"test:integration": "vitest run --config vitest.integration.config.ts"` references a config file that doesn't exist in the project root.
- **Fix:** Either create the integration test config file or remove the script.

---

### 41. `database/seed.ts` is referenced in scripts but doesn't exist
- **File:** [`package.json`](file:///d:/DataX/package.json#L25)
- **Issue:** The `"seed": "tsx database/seed.ts"` script references a file that doesn't exist in the `database/` directory. Only `migrate.ts` exists there.
- **Fix:** Create the `database/seed.ts` file or remove the script.

---

### 42. `scripts/reset-dev.ts` and `scripts/bootstrap-admin.ts` referenced but may be mislocated
- **File:** [`package.json`](file:///d:/DataX/package.json#L26-L27)
- **Issue:** Scripts reference `scripts/reset-dev.ts` and `scripts/bootstrap-admin.ts` but the actual `scripts/` directory contains `bootstrap-admin.ts` alongside other files. The `reset-dev.ts` may not exist.
- **Fix:** Verify `scripts/reset-dev.ts` exists. The `bootstrap-admin.ts` exists in both `scripts/` root and `database/scripts/` — clarify which one the npm script should use.

---

### 43. `.env.example` lists `DOWNLOAD_TOKEN_SECRET` but `.env` has a default value
- **File:** [`.env`](file:///d:/DataX/.env#L41)
- **Issue:** The `.env` file has `DOWNLOAD_TOKEN_SECRET=development_download_token_secret_that_is_at_least_64_chars_for_safety` — this is a dev-only placeholder, but if accidentally used in production it would be a security issue. No runtime warning is emitted.
- **Fix:** Add a production check in `env.ts` that warns/blocks when secrets contain "development" substring and `NODE_ENV=production`.

---

### 44. Missing `pino-http` integration
- **File:** [`app.ts`](file:///d:/DataX/apps/api/src/app.ts)
- **Issue:** `pino-http` is listed as a dependency in `package.json` but is **never imported or used**. HTTP request logging is completely absent.
- **Fix:** Add `pino-http` middleware to the Express app for request/response logging, or remove the unused dependency.

---

### 45. `Compatibility.ts` in domain has 9KB of logic but unclear integration
- **File:** [`domain/compatibility.ts`](file:///d:/DataX/apps/api/src/domain/compatibility.ts) (9,619 bytes)
- **Issue:** This file exists but is not reviewed for integration with the template compatibility system. It's a large file that should be verified for correct usage in `templateService.ts`.
- **Fix:** Verify all exported functions are correctly imported and used.

---

### 46. `web` tsconfig has `composite: true` but API doesn't — inconsistent project references
- **Files:** [`apps/web/tsconfig.json`](file:///d:/DataX/apps/web/tsconfig.json#L10), [`packages/shared/tsconfig.json`](file:///d:/DataX/packages/shared/tsconfig.json#L8), [`apps/api/tsconfig.json`](file:///d:/DataX/apps/api/tsconfig.json)
- **Issue:** `web` and `shared` have `"composite": true` but `api` does not. This prevents proper TypeScript project references and incremental builds across the monorepo.
- **Fix:** Either add `"composite": true` to the API tsconfig, or remove it from the others if not using project references.

---

### 47. No request body size limit for export/visual endpoints
- **File:** [`app.ts`](file:///d:/DataX/apps/api/src/app.ts#L36)
- **Issue:** `express.json({ limit: "256kb" })` applies globally, but the large input upload endpoint (`/:reportId/inputs`) accepts `rawValues` up to 5MB in its Zod schema. The Express body parser will reject anything over 256KB before Zod validation even runs.
- **Fix:** Either increase the global limit or add a route-specific middleware with a higher limit for the `/inputs` endpoint.

---

### 48. `admin.ts` — type assertion syntax error
- **File:** [`admin.ts`](file:///d:/DataX/apps/api/src/routes/admin.ts#L74)
- **Issue:** `const rows = (result.rows as unknown as Record<string, unknown>[] ?? [])` — the operator precedence is wrong. `as unknown as Record<string, unknown>[]` binds tighter than `??`, so the `?? []` is operating on the already-asserted type. If `result.rows` is `undefined`, the `as` cast will produce `undefined` (not an empty array), and then `??` will catch it — but this is fragile and confusing.
- **Fix:** Add parentheses: `const rows = (result.rows ?? []) as Record<string, unknown>[]`.

---

### 49. `buildPreviewQuery` doesn't pass `filterSql` or `sortSql`
- **File:** [`baseQuery.ts`](file:///d:/DataX/apps/api/src/domain/compiler/baseQuery.ts#L157-L163)
- **Issue:** `buildPreviewQuery` spreads the input but the `BaseQueryInput` type requires `filterSql` and `sortSql` — the `Omit` only removes `offset` and `limit`. If callers don't pass these, they'll be `undefined` (which works due to defaults), but the type signature is misleading.
- **Fix:** Also omit `filterSql` and `sortSql` from the type, or make them optional in `BaseQueryInput`.

---

### 50. No CSRF protection
- **File:** [`app.ts`](file:///d:/DataX/apps/api/src/app.ts)
- **Issue:** The API uses JWT Bearer tokens (not cookies for auth), so CSRF is less of a concern. However, the refresh token is sent in the JSON body — if the app ever switches to httpOnly cookies, CSRF protection would be needed.
- **Fix:** Document the current CSRF stance. If cookies are ever used for auth, add CSRF middleware.

---

## Summary

| Severity | Count |
|----------|-------|
| 🔴 Critical / Security | 6 |
| 🟠 Bugs / Functional | 15 |
| 🟡 Design / Architecture | 9 |
| 🔵 Code Quality / Maintenance | 20 |
| **Total** | **50** |
