# DataZen v2 — Technology Stack

DataZen v2 is a zero-React, server-rendered enterprise Oracle reporting platform built on **Node.js**, **TypeScript**, **Express 5**, **@kitajs/html** JSX, **HTMX**, **Alpine.js**, and **Tailwind CSS**, backed by **Oracle Database** and **Active Directory (LDAPS)**.

---

## 1. Core Runtime & Backend Framework

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **Node.js** | `>= 26.x LTS` | JavaScript/TypeScript server runtime | Hosts the DataZen HTTP server (`dist/src/server.js`), CLI migration runner, retention scripts, and healthcheck |
| **TypeScript** | `^5.7.3` | Statically typed superset of JavaScript | End-to-end type safety across server routes, domain compilers, repositories, views, and tests (`tsc`) |
| **Express** | `^5.1.0` | Minimalist web application framework | Page routing, REST/JSON APIs, static asset serving, middleware pipeline, and global error handling |
| **dotenv** | `^16.5.0` | Environment variable loader | Loads `.env` configuration in development, migrations, and standalone scripts |
| **Zod** | `^3.25.67` | Schema validation library | Validates and coerces all environment variables at startup ([env.ts](src/server/config/env.ts)), API payloads, and report specs |

---

## 2. Database & Data Access

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **Oracle Database** | `19c / 21c / XE` | Enterprise RDBMS | Stores all DataZen metadata (`DZ_*` tables), Global Temporary Tables (`DZ_TMP_*`), immutability triggers, and serves business report queries |
| **node-oracledb** | `^6.8.0` | Official Oracle Database driver for Node.js | Connection pooling (`thin` or `thick` mode), read-only query execution, bind-parameterized SQL, streaming exports, schema introspection, and migrations |
| **Custom SQL Migrator** (`tsx` / `dist`) | `database/migrate.ts` | Checksum-verified SQL migration & seed runner | Applies `V0001`–`V0021` DDL migrations and `S0001`/`S0003` seeds with SHA-256 verification and `DZ_SCHEMA_MIGRATIONS` locking |

---

## 3. Authentication, Directory & Security

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **ldapts** | `^7.4.0` | TypeScript LDAP/LDAPS client | Active Directory authentication over TLS (`ldaps://`), service-account user lookup, UAC status checks (disabled/locked/expired), user bind verification, and transitive `tokenGroups` SID resolution |
| **jsonwebtoken** | `^9.0.2` | JSON Web Token implementation | Signs and verifies short-lived HTTP-only access tokens (`SESSION_ACCESS_TTL_SEC`) and scoped export download tokens (`DOWNLOAD_TOKEN_SECRET`) |
| **helmet** | `^8.1.0` | HTTP security headers middleware | Enforces strict Content Security Policy (CSP), `X-Frame-Options`, `HSTS` (on HTTPS), `Referrer-Policy`, and `X-Content-Type-Options` |
| **cors** | `^2.8.5` | Cross-Origin Resource Sharing middleware | Restricts cross-origin requests with credentials to configured `CORS_ORIGINS` |
| **cookie-parser** | `^1.4.7` | HTTP cookie parsing middleware | Parses HTTP-only session cookies, refresh tokens, CSRF tokens, and flash notification cookies |
| **Custom CSRF & Rate Limiter** | Built-in | Double-submit/header (`x-dz-csrf`) CSRF & sliding-window limiter | Protects all mutating form/HTMX/API routes and enforces global IP rate limits + 5-failure/15-minute pre-bind login throttling |

---

## 4. Frontend, UI & Interactivity (Zero-React)

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **@kitajs/html** | `^4.2.0` | Fast server-side JSX-to-HTML engine | Renders all pages, layouts (`AppShell`), primitives, dashboards, report library, builders, and HTMX partials on the server |
| **HTMX** (`htmx.org`) | `^2.0.4` | HTML-over-the-wire library | Partial page updates, live report search/filtering, inline admin actions, execution pagination, and async modals without a SPA framework |
| **Alpine.js** | `^3.14.8` | Lightweight reactive DOM micro-framework | Client-side UI state for filter trees, dropdowns, tabs, modals, and form interactions |
| **Tailwind CSS** (`@tailwindcss/cli`) | `^4.0.9` | Utility-first CSS framework | Responsive styling, design tokens, cards, tables, badges, and layout grid compiled to `public/css/app.css` |
| **@fontsource/poppins** | `^5.3.1` | Self-hosted Poppins webfont package | Offline/intranet-safe typography served locally from `public/fonts` (no external CDN dependency) |
| **CodeMirror 6** (`@codemirror/view`, `state`, `commands`, `lang-sql`) | `^6.44.2` / `^6.x` | Modular browser code editor | SQL syntax highlighting, line numbers, keyboard shortcuts, and editing in the **SQL Report Builder** and **Browse Data** SQL console |
| **Custom SVG Chart Renderer** | Built-in (`svgChart.ts`) | Server-side SVG chart generator | Renders bar, line, and pie/KPI charts on reports and Admin Dashboards without client charting libraries |

---

## 5. Exports & Streaming

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **ExcelJS** | `^4.4.0` | Excel workbook reader/writer | Generates styled `.xlsx` report exports (streaming large datasets up to `MAX_ROWS_EXPORT`) |
| **Node.js Streams** | Built-in | Native streaming I/O | Streams CSV and XLSX report exports and execution audit input/output files directly to HTTP responses |
| **compression** | `^1.8.0` | Gzip/Deflate HTTP response compression | Compresses HTML, JSON, CSS, and JS responses |

---

## 6. Logging, Observability & Operations

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **Pino** | `^9.6.0` | High-performance structured JSON logger | Application, database, auth, and audit error logging |
| **pino-http** | `^10.4.0` | Express HTTP request logger | Per-request structured logging correlated with `requestId` (`x-request-id`) |
| **pino-roll** | `^3.1.0` | Log file rotation transport | Daily/size-based log rotation in `LOG_DIR` (`C:\DataZen\logs`) |
| **PM2** | External (`ecosystem.config.cjs`) | Node.js process manager | Runs DataZen in production with auto-restart, memory limits (`2200M` / `--max-old-space-size=1536`), `UV_THREADPOOL_SIZE=32`, and `--max-http-header-size=131072` |
| **Nginx** | External (`nginx-intranet.conf`) | Reverse proxy & TLS terminator | HTTPS termination (TLS 1.2/1.3), `proxy_buffering off` for streaming exports/SSE, and intranet routing |
| **Windows Task Scheduler** | OS Built-in | Scheduled job runner | Runs periodic health checks (`dist/deploy/healthcheck.js`) and nightly retention cleanup (`dist/scripts/retention.js`) |

---

## 7. Build, Testing & Developer Tooling

| Tool / Package | Version | Description | Used For (Features) |
|---|---|---|---|
| **esbuild** | `^0.25.0` | Ultra-fast JS/TS bundler | Bundles and minifies browser scripts (`sql-editor.ts`, `visual-builder.ts`, `notifications.ts`) into `public/js/` |
| **tsx** | `^4.19.4` | TypeScript execution engine | Runs dev server (`tsx watch`), database migrations (`migrate.ts`), AD bootstrap (`bootstrap-ad-group.ts`), retention, and load-test scripts |
| **concurrently** | `^9.1.2` | Multi-command runner | Runs `tsx watch` and Tailwind CSS `--watch` simultaneously during `npm run dev` |
| **Vitest** | `^3.2.1` | Unit & integration test runner | Runs the 37-file test suite (166 tests) covering compiler, SQL mode, RBAC, AD auth, exports, templates, and security |
| **ESLint** (`eslint`, `typescript-eslint`, `eslint-plugin-boundaries`) | `^9.21.0` / `^8.26.0` / `^5.0.1` | Linter & architectural boundary enforcer | Enforces TypeScript code quality and strict layer boundaries across `src/` and `tests/` (`npm run lint`) |
