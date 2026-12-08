# DataZen — Zero-React Implementation Plan (Node.js + Server-Rendered HTML + HTMX + Alpine.js + Active Directory)

**Document version:** 3.0 — Zero-React / Zero-SPA Architecture  
**Auth model:** On-prem Active Directory over LDAPS (no local passwords anywhere)  
**Runtime shape:** Single Node.js 22 LTS process (Express 5 + Server-Rendered HTML + HTMX + Alpine.js + `oracledb`), no React, no Next.js, no SPA bundler.

---

## 1. What Changes & Why Zero-React

Eliminating React removes the entire virtual DOM, client-side router, client state stores, and hydration layer—while keeping **100% of DataZen's Oracle, SQL compiler, GTT, streaming export, RBAC, and AD LDAPS architecture intact**.

| Concern | React / Next.js Plan | Zero-React Plan (This Document) |
|---|---|---|
| **UI Rendering** | React 19 + Next.js App Router / Vite SPA | Server-rendered HTML via **`@kitajs/html`** (type-safe JSX-to-string at compile time, **zero React runtime**) |
| **Partial Updates & Interactivity** | Client state + JSON `fetch()` + re-render | **HTMX** (`htmx.org`, ~14 KB) swapping server-rendered HTML fragments (`<table>`, `<fieldset>`, `<dialog>`) |
| **Local UI Micro-State** | `useState` / `useReducer` / Zustand | **Alpine.js** (~15 KB) for tabs, sidebar collapse, dropdowns, column drag-order, keyboard shortcuts |
| **SQL Editor / Viewer** | `@uiw/react-codemirror` | Vanilla **CodeMirror 6** (`@codemirror/view`, `@codemirror/lang-sql`) mounted directly on a `<div data-sql-editor>` |
| **Forms & Validation** | React Hook Form / `useActionState` | Native `<form>` + `hx-post` / `hx-put` + server-side Zod validation returning inline HTML error fragments |
| **Navigation** | Client router / RSC | Standard multi-page HTML navigation + `hx-boost="true"` (optional) + `HX-Redirect` |
| **Data Fetching & Caching** | TanStack Query / RSC | Direct `await service.get(...)` in Express route handlers before rendering HTML |
| **API / Automation Surface** | Next.js Route Handlers | Express 5 `/api/v1/*` JSON endpoints (for programmatic/integration tests) + `/ui/*` or page routes for HTML/HTMX |
| **Styling** | Tailwind CSS + PostCSS/Next | **Tailwind CSS CLI (`@tailwindcss/cli`)** compiling `styles.css` → `public/app.<hash>.css` |
| **Build Complexity** | `next build` / Vite | `tsc` + Tailwind CLI + esbuild (one tiny bundle for `codemirror` + `htmx` + `alpinejs`) |

---

## 2. Core Non-Negotiable Rules

1. **Every user-supplied value is an Oracle bind variable**, never interpolated into SQL text.
2. **Identifiers come from validated Oracle metadata**, never from request strings.
3. **One connection owns an entire execution** (`ExecutionSession` + `AsyncLocalStorage` guard for GTT affinity).
4. **Published report versions are immutable** (enforced at repository + Oracle trigger layers).
5. **No password, hash, or credential ever enters `DZAPP`**. All auth is LDAPS bind against Active Directory.
6. **LDAP filter and DN values are RFC 4515 escaped**, never interpolated.
7. **XSS prevention without React**: `@kitajs/html` auto-escapes `{...}` expressions by default, and `Html.escape()` / strict ESLint rules ban unescaped `{raw}` output except for trusted server-rendered sub-templates. All report cell values and SQL viewer text are HTML-escaped.
8. **Zero client-side SQL exposure**: `sqlText` and `sourceExpression` are never rendered into user-facing HTML or `data-*` attributes.
9. **Single Node process (`instances: 1`, `fork` mode)** until cross-worker cancellation/input-spill is explicitly enabled.

---

## 3. Architecture at a Glance

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  Browser (Chrome / Edge, Office LAN & VPN)                               │
│  Server-rendered HTML + HTMX (14 KB) + Alpine.js (15 KB) + CodeMirror 6  │
│  No React, no virtual DOM, no client-side router, no JSON hydration      │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ HTTPS (internal CA / Nginx / IIS / Node TLS)
┌───────────────────────────────▼──────────────────────────────────────────┐
│  Node.js 22 LTS Process (Express 5, PM2 fork ×1)                         │
│                                                                          │
│  Middleware: helmet (CSP) → cors → requestId → pinoHttp → cookieParser   │
│              → rateLimit → authenticate (dz_at / dz_rt) → csrf           │
│                                                                          │
│  Routes:                                                                 │
│   ├── HTML Pages & HTMX Partials (src/web/routes/* + src/web/views/*)    │
│   ├── Streaming XLSX Export (GET /exports/download?token=...)            │
│   ├── SSE Events (GET /events)                                           │
│   └── JSON API (/api/v1/*) for health, scripts, and integration tests    │
│                                                                          │
│  Core Server (src/server/):                                              │
│   ├── auth/        AD LDAPS client, tokenGroups, SID mapper, sessions    │
│   ├── domain/      compiler, operators, filter tree, compatibility       │
│   ├── services/    business logic & Oracle transaction boundaries        │
│   ├── repositories/raw SQL + mappers (accept conn, never acquire one)    │
│   └── db/          oracledb thin pool, ExecutionSession, GTT, errorMapper│
└──────────────┬────────────────────────────────────┬──────────────────────┘
               │ oracledb thin (pool 2–20+)         │ ldapts over LDAPS 636
┌──────────────▼──────────────────┐      ┌──────────▼──────────────────────┐
│  Oracle 19c+ (DZAPP schema)     │      │  Active Directory (DC)          │
│  metadata + GTTs (DZ_TMP_*)     │      │  bind, tokenGroups, SID lookup  │
│  DZAPP_READ → business views    │      │  read-only service account      │
└─────────────────────────────────┘      └─────────────────────────────────┘
```

---

## 4. Technology Stack

| Layer | Choice | Notes |
|---|---|---|
| **Runtime** | Node.js 22 LTS | `AsyncLocalStorage`, `--env-file`, native `fetch`, Web/Node streams |
| **HTTP Server** | Express 5 (`express`) | Native async error handling, `helmet`, `cookie-parser`, `compression` |
| **HTML Templating** | `@kitajs/html` | Type-safe JSX syntax compiled to fast HTML strings (zero React, auto-escaped) |
| **Dynamic UI** | `htmx.org` | Partial DOM swaps (`hx-post`, `hx-get`, `hx-target`, `hx-swap`), `HX-Trigger` toasts |
| **Local UI State** | `alpinejs` | Lightweight reactive attributes (`x-data`, `x-show`, `x-on`) for modals, tabs, sidebar |
| **SQL Editor** | `@codemirror/view`, `@codemirror/state`, `@codemirror/lang-sql` | Vanilla JS/TS mount (~30 lines), no React wrapper |
| **CSS** | Tailwind CSS v4 (`@tailwindcss/cli`) | Design tokens in `tokens.css`; compiled to static CSS |
| **Oracle Driver** | `oracledb` 6.x (thin mode) | `ExecutionSession`, `executeMany`, `toQueryStream()`, `callTimeout`, `conn.break()` |
| **Active Directory** | `ldapts` | Pure JS LDAPS client, `tokenGroups` SID resolution, RFC 4515 escaping |
| **Tokens & Validation** | `jsonwebtoken` + `zod` | Signed `dz_at` JWT, hashed `dz_rt` in Oracle, Zod schemas at all boundaries |
| **Excel Export** | `exceljs` (`WorkbookWriter`) | Streaming XLSX (`useSharedStrings: false`) piped directly to Express `res` |
| **Logging** | `pino` + `pino-http` + `pino-roll` | Structured JSON logs with redaction |
| **Testing** | `vitest`, `supertest`, `@playwright/test` | Unit, 60+12 injection suites, Oracle/API integration, Playwright E2E + axe |

---

## 5. How Key UI Screens Work Without React

### 5.1 Report Runner (`/reports/:id/run`)
- **Initial Load (`GET /reports/:id/run`)**:
  - Server authenticates, checks `CAN_RUN`, loads `UserReportDefinition` (no SQL, sensitive/restricted columns stripped), and renders the full HTML page: `AppShell` + `ParametersPanel` + `ColumnSelector` + `FilterBuilder` + `SortBuilder` + empty `ResultsPanel`.
- **Filter Builder (HTMX + Server-Rendered Fragments)**:
  - Each `FilterGroup` renders as a `<fieldset>` and each `FilterCondition` as a row with indexed form fields (`filter[0][fieldKey]`, etc.).
  - Clicking **`+ Condition`** or **`+ Group`** sends `hx-post="/reports/:id/partials/filter-tree"` with `hx-include="closest form"` so the entire current runner form (in-flight typed filter values, checked columns, parameters, sorts) is submitted—preventing any unpersisted edits from being wiped out when the `<fieldset>` swaps.
  - Changing a field triggers `hx-get="/reports/:id/partials/filter-row?fieldKey=..."` with `hx-trigger="change delay:150ms"` and `hx-sync="closest form:replace"` (debounced and request-cancelled) so rapid keyboard selection never races or overwrites a newer fragment; active `<input>` fields use `hx-preserve` (or targeted row-only swaps) to avoid losing focus/caret while typing.
- **Running & Paging (`POST /reports/:id/execute`)**:
  - Submitting the runner form (`Ctrl+Enter` or **Run** button) sends `hx-post="/reports/:id/execute"` targeting `#results-panel`.
  - Server compiles the query, executes the bounded page (`pageSize + 1`), records `DZ_REPORT_EXECUTIONS`, and returns the rendered `<table>` + pagination bar + row count + timing strip HTML!
  - **No client-side virtualization library needed**: Since pages are bounded (50–500 rows max), a clean semantic `<table>` with `position: sticky` headers renders instantaneously in Chrome/Edge with native `<thead>`/`<th scope="col">` accessibility.
- **Cancelling (`POST /executions/:execId/cancel`)**:
  - While an execution is in flight, Alpine.js shows the elapsed timer and a **Cancel** button (`hx-post="/executions/:execId/cancel"`), which calls `conn.break()`.
- **Large Input Dialog (`POST /api/v1/inputs`)**:
  - Native HTML `<dialog>` opened by Alpine.js; pasting/uploading 50,000 values posts via `fetch()` or `hx-post` to `/reports/:id/inputs`, returning the `inputRef` badge and duplicate/invalid summary fragment.
- **Excel Export (`POST /reports/:id/export` → `GET /exports/download?token=...`)**:
  - `fetch()` posts the runner config, receives a single-use 60-second signed JWT download token, and triggers `window.location.assign('/exports/download?token=...')` so the browser streams the XLSX directly to disk with zero JS memory buffering.
  - If Oracle fails **before** the first byte is streamed, `GET /exports/download` returns a styled HTML error page (or redirects back to `/reports/:id/run?exportError=...`) rather than raw JSON so the user never lands on a raw JSON error screen.

### 5.2 SQL Report Builder (`/reports/:id/build-sql`) & Visual Builder (`/reports/:id/build-visual`)
- **SQL Editor**: A `<div id="sql-editor" data-target-input="#sql-text-input">` element initialized by a 30-line TypeScript module (`public/js/sql-editor.js`) using vanilla CodeMirror 6 that syncs changes into a hidden `<textarea name="sqlText">` for standard form/HTMX submission. Keep `#sql-editor` **outside** any HTMX-swapped target (such as Describe results or metadata tabs) so CodeMirror is never destroyed and preserves undo history and cursor position across swaps (with an `htmx:load` / Alpine `x-init` guard if re-mounted).
- **Describe (`hx-post="/reports/:id/versions/:vid/describe"`)**: Server runs `SELECT * FROM (...) WHERE 1=0` and swaps only `#describe-results-panel`, returning the updated Output Columns HTML table with New / Removed / Type-Changed diff badges.
- **Visual Builder**: Multi-step wizard (`hx-post` per step or Alpine.js step tabs backed by server validation) with live SQL preview (`SQLViewer` read-only CodeMirror) and 100-row Test Grid partial.

### 5.3 Authentication, CSRF & Session Refresh
- **Cookies**:
  - `dz_at`: `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=900` (signed JWT with `sub`, `sid`, `ep`, `perm[]`).
  - `dz_rt`: `HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=28800` (hashed in `DZ_USER_SESSIONS`).
  - `dz_csrf`: `Secure; SameSite=Lax; Path=/` (double-submit token).
  - *Why `SameSite=Lax` on `dz_rt` (instead of `Strict`):* Intranet users frequently open report bookmarks/links from Outlook or Teams. With `SameSite=Lax`, top-level `GET` navigations send `dz_at`/`dz_rt` so deep links work seamlessly even when `dz_at` has expired—while all state-changing routes (`POST`/`PUT`/`PATCH`/`DELETE`) are protected by `SameSite=Lax` **plus** the mandatory `x-dz-csrf` double-submit header. (Document this explicitly so nobody switches `dz_rt` back to `Strict` and breaks deep links.)
- **HTMX CSRF & Expired Session Handling**:
  - `AppShell` sets `<body hx-headers='{"x-dz-csrf": "..."}'>` so every HTMX `POST`/`PUT`/`PATCH`/`DELETE` automatically sends the CSRF header.
  - On expired `dz_at` during a page navigation (`GET`), Express middleware checks `dz_rt` and transparently rotates/refreshes or redirects to `/login?next=...`.
  - On expired `dz_at` during an HTMX/fetch `POST`, the server returns `401` with `HX-Redirect: /login?reason=session_expired` (or a small client `htmx:responseError` listener calls `POST /auth/refresh` once and retries the HTMX request).

---

## 6. Repository Structure

```text
datazen/
├─ package.json                    # Single package (no workspaces, no Vite, no Next)
├─ tsconfig.json
├─ eslint.config.mjs               # Bans react*, dangerouslySetInnerHTML, unescaped raw HTML
├─ .env.example
├─ .gitignore
├─ deploy/
│  ├─ ecosystem.config.cjs         # PM2 fork ×1 running dist/server.js
│  ├─ install-windows.md
│  └─ healthcheck.ts
├─ public/
│  ├─ css/app.css                  # Compiled Tailwind CSS
│  └─ js/
│     ├─ htmx.min.js               # Vendored (no CDN dependency on intranet)
│     ├─ alpine.min.js             # Vendored
│     └─ sql-editor.js             # Bundled vanilla CodeMirror 6 mount
├─ src/
│  ├─ server.ts                    # Bootstrap: env → logger → Oracle pool → migrations check → listen
│  ├─ app.ts                       # Express 5 app assembly + middleware order
│  ├─ config/                      # env.ts (Zod + invariants), logger.ts (Pino), settings.ts
│  ├─ middleware/                  # requestId, authenticate, authorize, csrf, rateLimit, errorHandler
│  ├─ web/
│  │  ├─ client/                   # TypeScript source for sql-editor.ts (compiled via esbuild)
│  │  ├─ routes/                   # HTML page & HTMX partial routes (auth, dashboard, reports, runner, builders, templates, admin)
│  │  └─ views/                    # @kitajs/html typed JSX components & partials:
│  │     ├─ layouts/               # AppShell.tsx, AuthShell.tsx, AdminShell.tsx
│  │     ├─ components/            # Button, Badge, Modal, Table, EmptyState, Toast, Pagination
│  │     └─ partials/              # FilterBuilder.tsx, ResultGrid.tsx, DescribeDiff.tsx, etc.
│  ├─ api/                         # /api/v1/* JSON routes (health, ready, inputs, exports, integration)
│  └─ server/
│     ├─ auth/                     # ad/ (client, filter, sid, errors, groupResolver, authenticate), session, permissions, guards
│     ├─ domain/                   # compiler/, operators/, filters/, visual/, sqlmode/, versioning/, errors/
│     ├─ db/                       # pool.ts, raw.ts, executionSession.ts, sessionGuard.ts, gtt.ts, errorMapper.ts, stream.ts
│     ├─ services/                 # auth, user, role, mapping, datasource, report, version, publish, describe, template, compatibility, execution, export, audit, settings, downloadToken
│     ├─ repositories/             # raw SQL + mappers (accept conn, never acquire one)
│     └─ utils/                    # ids, hash, redact, dates, streams
├─ database/                       # Custom Oracle migration runner (V0001..V0014) + seeds (S0001..S0003)
├─ scripts/                        # bootstrap-ad-group.ts, retention.ts, package-release.mjs
└─ tests/
   ├─ unit/                        # Vitest: compiler, injection (SQL + LDAP), operators, filterTreeOps, compatibility, HTML escaping
   ├─ integration/                 # Vitest + Supertest: real Oracle GTT, pool, AD fake, RBAC matrix, HTML/HTMX routes
   └─ e2e/                         # Playwright: login, visual/SQL builders, nested filters, large inputs, XLSX export, axe a11y
```

---

## 7. Implementation Phases (Zero-React)

| Phase | Scope | Key Deliverables |
|---|---|---|
| **Phase 0** | Environment, Oracle & AD Proofs | Node 22 LTS, `oracledb` thin mode, GTT same-session proof, SQL corpus wrap check, LDAPS 636 (`AD_TLS_CA_PATH` for enterprise Root CA, never `rejectUnauthorized: false`), base-scope `tokenGroups` on user DN + little-endian `sidToString()` verification, and AD bind error capture. |
| **Phase 1** | Server Foundation & HTML Shell | Express 5 + `@kitajs/html` + Tailwind CLI + vendored HTMX/Alpine.js, Oracle pool + `AsyncLocalStorage`, Pino logging, `/health` & `/ready`, `database/migrate.ts`. |
| **Phase 2** | Active Directory Auth & Sessions | `ldapts` LDAPS client, RFC 4515 `escapeFilter()`, `sidToString()`, pre-bind lockout (`DZ_LOGIN_ATTEMPTS`), `dz_at`/`dz_rt`/`dz_csrf` cookies, `/login` HTML page, `scripts/bootstrap-ad-group.ts`. |
| **Phase 3** | Users, Roles, AD Mappings & RBAC | `DZ_AD_GROUP_ROLE_MAPPINGS`, `GRANT`/`DENY` overrides, permission cache, `/admin/users`, `/admin/roles`, `/admin/directory`, `/admin/signins` (HTMX tables + drawers). |
| **Phase 4** | Report Domain, Versioning & Data Sources | `DZ_REPORTS`, `DZ_REPORT_VERSIONS` immutability triggers, `DZ_DATA_SOURCES` introspection, per-report grants + column restrictions, `/admin/reports`, `/admin/datasources`. |
| **Phase 5** | Existing-SQL Report Builder | SQL validator, describe-run service, wrappability warnings, vanilla CodeMirror 6 island (`sql-editor.ts`), `/reports/:id/build-sql` with HTMX Describe diff & tabs. |
| **Phase 6** | Query Compiler & HTMX Report Runner | 16-operator catalogue, filter tree compiler + 60-payload injection suite, `/reports/:id/run` with HTMX `FilterBuilder`, `ColumnSelector`, `SortBuilder`, and paged `<table>` `ResultGrid`. |
| **Phase 7** | Execution Engine, GTT & Concurrency | `ExecutionSession` + `AsyncLocalStorage` guard, `DZ_TMP_*` `executeMany`, `/reports/:id/inputs` 50k paste/upload dialog, `conn.break()` cancel, global/user/export semaphores. |
| **Phase 8** | Streaming Excel Export | `exceljs` `WorkbookWriter` (`useSharedStrings: false`) piped to Express `res` via `GET /exports/download?token=...`, formula-injection neutralization. |
| **Phase 9** | Templates & Compatibility Engine | `DZ_REPORT_TEMPLATES`, publish-time revalidation (`VALID` / `NEEDS_REVIEW` / `INVALID`), auto-repair, `/templates` + reconciliation `<dialog>`. |
| **Phase 10** | Visual Report Builder | `DZ_DATA_SOURCES` join builder (`T0..Tn`), admin base filters, read-only CodeMirror SQL preview, `/reports/:id/build-visual` wizard. |
| **Phase 11** | Audit, Settings & Admin Consoles | `/admin/audit`, `/admin/executions`, `/admin/settings`, `/admin/system`, `scripts/retention.ts`. |
| **Phase 12** | Security, A11y & Hardening | Route-guard enumeration test, SQL+LDAP injection CI gate, HTML XSS audit, WCAG 2.1 AA (Playwright + axe), chaos tests. |
| **Phase 13** | Intranet Deployment & Cutover | `tsc` + Tailwind + esbuild release zip, PM2 (`fork`, `instances: 1`), HTTPS (Nginx/IIS/Node TLS), Windows Task Scheduler healthcheck & retention, v1 → v2 cutover. |

---

## 8. Build & Deployment (No React / No Next.js)

### Build Scripts (`package.json`)
```json
{
  "scripts": {
    "dev": "concurrently \"tsx watch src/server.ts\" \"tailwindcss -i src/web/styles/app.css -o public/css/app.css --watch\"",
    "build:css": "tailwindcss -i src/web/styles/app.css -o public/css/app.css --minify",
    "build:client": "esbuild src/web/client/sql-editor.ts --bundle --minify --outfile=public/js/sql-editor.js",
    "build:server": "tsc",
    "build": "npm run build:css && npm run build:client && npm run build:server",
    "start": "node --max-http-header-size=2097152 --env-file=C:\\DataZen\\config\\.env dist/server.js"
  }
}
```

### Why This Is Ideal for Office Intranet + VPN
- **Tiny client payload**: ~30 KB total (HTMX + Alpine.js + compiled CSS) for normal report users; CodeMirror only loads on admin builder pages.
- **Zero React / Next.js upgrades or hydration bugs**: Standard HTTP + HTML + SQL.
- **Vendored assets**: `htmx.min.js`, `alpine.min.js`, and `sql-editor.js` are served locally from `public/js/`—works on air-gapped or restricted intranets with zero external CDN calls.
- **Single-process Node (`instances: 1`)**: Preserves GTT `ExecutionSession`, `inFlight` cancellation, SSE clients, semaphores, and single-use download tokens.
