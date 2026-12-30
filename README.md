<a id="top"></a>

<div align="center">

<img src="docs/assets/banner.svg" alt="DataZen Analytics v2 — Enterprise Oracle Reporting Platform" width="100%" />

<br />

[![Node.js](https://img.shields.io/badge/Node.js-26.15_LTS-0284c7?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-0369a1?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-5.1-0f172a?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Oracle](https://img.shields.io/badge/Oracle-19c_/_21c_/_XE-c2410c?style=for-the-badge&logo=oracle&logoColor=white)](https://www.oracle.com/database/)
[![HTMX](https://img.shields.io/badge/HTMX-2.0-0ea5e9?style=for-the-badge&logo=htmx&logoColor=white)](https://htmx.org/)
[![Alpine.js](https://img.shields.io/badge/Alpine.js-3.14-0d9488?style=for-the-badge&logo=alpinedotjs&logoColor=white)](https://alpinejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4.0-38bdf8?style=for-the-badge&logo=tailwindcss&logoColor=0f172a)](https://tailwindcss.com/)
[![Tests](https://img.shields.io/badge/Tests-37%2F37_Files_·_166_Passed-0d9488?style=for-the-badge&logo=vitest&logoColor=white)](#testing--verification)

<br />

**A fast, zero-React, security-hardened enterprise reporting platform for Oracle Database and Active Directory (LDAPS).**

<p>
  <a href="#features"><strong>Features</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="#security-architecture"><strong>Security</strong></a> ·
  <a href="#rbac-roles--permissions"><strong>RBAC Matrix</strong></a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="#database-overview"><strong>Database</strong></a> ·
  <a href="#routes--apis"><strong>Routes</strong></a> ·
  <a href="#documentation-hub"><strong>Docs</strong></a>
</p>

</div>

---

## At a Glance

<div align="center">

| ⚡ Zero-React Runtime | 🗄 Oracle Schema | Migrations & Seeds | RBAC Model | Test Coverage | Security Audit |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **SSR + HTMX** | **31 Tables** | **`V0001`–`V0021`** | **4 Roles · 17 Perms** | **37 Files · 166 Tests** | **Phases 0–8 + Prod** |
| Single Node 26 process | 27 base · 3 GTT · 1 ledger | `S0001` + `S0003` seeds | Fail-closed report ACLs | Vitest + Playwright specs | Dual-pool & SQL sandbox |

</div>

> **Why Zero-React?** DataZen v2 renders HTML directly on the server with `@kitajs/html`, enhances partial updates with **HTMX**, handles lightweight client state with **Alpine.js**, and ships self-hosted **Poppins** fonts — delivering instant page loads, minimal JS payloads, and zero external CDN dependencies inside corporate intranets.

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🧭 Visual &amp; SQL Report Builders</h3>
      <ul>
        <li><strong>Visual Builder:</strong> Point-and-click table joins, column selection, sorting, and parameterized filter rules with live preview.</li>
        <li><strong>SQL Builder:</strong> Embedded <strong>CodeMirror 6</strong> editor with Oracle SQL syntax highlighting, schema introspection (<code>describe</code>), test runs, and sandboxed validation.</li>
        <li><strong>Version Lifecycle:</strong> Immutable <code>PUBLISHED</code>, <code>SUPERSEDED</code>, and <code>ARCHIVED</code> versions with clean <code>DRAFT</code> cloning &amp; cascade delete.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>▶️ Report Runner &amp; Saved Templates</h3>
      <ul>
        <li>Nested filter trees (AND/OR groups), date/range/multi-value parameter inputs, and large IN-list execution via session-private Oracle GTTs (<code>DZ_TMP_*</code>).</li>
        <li>Personal saved filter/parameter <strong>Templates</strong> and <strong>Favorites</strong> for one-click recurring runs.</li>
        <li>Role-aware <strong>Home</strong> experience: standard users see <em>Reports</em>, <em>My Templates</em>, and <em>Execution History</em>; admins unlock <em>Dashboard</em> and <em>Administration</em>.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📊 Streaming Exports &amp; Dashboards</h3>
      <ul>
        <li>Backpressure-aware streaming <strong>XLSX</strong> (ExcelJS) and <strong>CSV</strong> exports up to <code>MAX_ROWS_EXPORT</code> (default <code>500,000</code> rows) with disconnect abort handling.</li>
        <li>Short-lived, single-use, DB-backed download tokens (<code>DZ_CONSUMED_DOWNLOAD_TOKENS</code>) bound to user &amp; execution.</li>
        <li><strong>Admin Dashboards</strong> with KPI tiles and server-rendered <strong>SVG charts</strong> (zero client charting bundle).</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛡️ Enterprise Governance &amp; Audit Ops</h3>
      <ul>
        <li><strong>Active Directory (LDAPS)</strong> sign-in with transitive <code>tokenGroups</code> SID resolution and self-service group-to-role mapping at <code>/admin/directory</code>.</li>
        <li>Immutable audit trail (<code>DZ_AUDIT_EVENTS</code>) with IPv6/long User-Agent support, execution tracking, and cancel controls.</li>
        <li>Automatic hourly cleanup &amp; manual date-range deletion of Excel audit input/output artifacts (<code>AUDIT_ARTIFACT_RETENTION_DAYS</code>) plus <strong>Maintenance Mode</strong>.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Architecture

DataZen v2 runs as a single hardened **Node.js 26 LTS** process behind an HTTPS reverse proxy (**Nginx** or IIS ARR), using **two separate Oracle connection pools** to isolate application metadata from user-triggered report queries.

```mermaid
flowchart LR
    subgraph Client["Office LAN / VPN Users"]
        Browser["Browser (HTMX + Alpine + CodeMirror 6)"]
    end

    subgraph Proxy["Edge (TLS 1.2 / 1.3)"]
        Nginx["Nginx Reverse Proxy\n:443 · proxy_buffering off"]
    end

    subgraph App["DataZen v2 Server (Node.js 26 LTS)"]
        Express["Express 5 + @kitajs/html SSR\n127.0.0.1:3000"]
        Security["Helmet · CSRF · Rate Limit\nJWT + Refresh Rotation"]
        Sandbox["SQL Sandbox · Allowlist\nFilter & ACL Enforcement"]
        Stream["Streaming XLSX / CSV\n& SVG Chart Engine"]
    end

    subgraph Infra["Enterprise Infrastructure"]
        AD["Active Directory (LDAPS :636)\ntokenGroups SID Resolution"]
        DZAPP[("Oracle Pool 1: DZAPP\nMetadata · RBAC · Audit · 31 Tables")]
        RPT[("Oracle Pool 2: DZ_RPT_READER\nRead-Only Business Views + GTTs")]
        Disk["Audit Artifacts & Pino Logs\nC:\\DataZen\\logs\\"]
    end

    Browser -->|HTTPS| Nginx
    Nginx -->|HTTP loopback| Express
    Express --> Security
    Security -->|LDAPS + CA PEM| AD
    Security --> DZAPP
    Express --> Sandbox
    Sandbox --> RPT
    Sandbox --> Stream
    Stream --> Disk
```

### Sign-In &amp; Sandboxed Query Flow

```mermaid
sequenceDiagram
    actor User
    participant App as DataZen v2
    participant AD as AD (LDAPS :636)
    participant Meta as Oracle (DZAPP)
    participant Reader as Oracle (DZ_RPT_READER)

    User->>App: POST /auth/login (username, password)
    App->>Meta: Check pre-bind throttle (5 fails / 15 min)
    App->>AD: Service search + user bind + UAC status check
    AD-->>App: objectGUID, profile, tokenGroups SIDs
    App->>Meta: Upsert DZ_USERS + resolve role mappings + create session
    App-->>User: HttpOnly Access JWT + Refresh + CSRF cookies

    User->>App: POST /reports/:id/execute (filters, params)
    App->>Meta: Verify PERMISSION_EPOCH, IS_RESTRICTED ACL & hidden cols
    App->>App: Compile parameterized SQL & validate sandbox rules
    App->>Reader: SET TRANSACTION READ ONLY + query (+ DZ_TMP_* GTT binds)
    Reader-->>App: Result rows (bounded & timed out)
    App->>Meta: Record execution & immutable audit event
    App-->>User: Rendered HTML grid / streaming XLSX or CSV download
```

---

## Security Architecture

DataZen v2 includes comprehensive hardening across authentication, database isolation, SQL compilation, exports, and operations:

| Layer | Implemented Control |
| :--- | :--- |
| **Dual Oracle Pools** | Report execution, previews, exports, and browsing run on `DZ_RPT_READER` (`SET TRANSACTION READ ONLY`) with zero grants on `DZAPP.DZ_*` metadata tables or `DBMS_*`/`UTL_*` packages. |
| **SQL Sandbox & Allowlist** | Enforces strict relation allowlisting ([allowlist.ts](src/server/domain/datasources/allowlist.ts)) blocking system schemas (`SYS`, `SYSTEM`, `APEX_*`, etc.) and internal prefixes (`DZ_`, `DBA_`, `ALL_`, `USER_`, `V$`, etc.); cross-scope shadowing and unsafe constructs are rejected before execution. |
| **Fail-Closed Report ACLs** | Reports default to `IS_RESTRICTED = 'Y'` (`V0018`); `REPORT_ADMIN` explicitly does **not** hold `report.access.all`, preventing silent ACL bypass. Hidden/sensitive columns and linked filter fields (`V0019`) are shielded from inference. |
| **Version Immutability** | `DZ_IMMUTABILITY_CTX` package restricted with Oracle **`ACCESSIBLE BY`** (`V0021`) plus **5 compound triggers** protect `PUBLISHED`/`SUPERSEDED`/`ARCHIVED` versions, columns, filter fields, parameters, and operators while permitting clean `DRAFT` deletes without `ORA-04091`. |
| **AD & Session Security** | LDAPS-only in production with strict CA PEM verification (`AD_TLS_CA_PATH`), 5-fail/15-min pre-bind throttle (prevents AD lockout DoS), account state checks (`533` disabled, `775` locked, `532` expired), unique hashed refresh tokens, `PERMISSION_EPOCH` instant session revocation (`V0016`), and `DEV_LOCAL_AUTH=false` hard-enforced outside loopback HTTP dev. |
| **HTTP, CSRF & Exports** | Helmet CSP/HSTS, strict canonical HTTPS `CORS_ORIGINS`, numeric/subnet `TRUST_PROXY`, `x-dz-csrf` protection, single-use DB-backed download tokens, formula-injection sanitization in audit XLSX headers/keys, and backpressure-aware streaming with client-disconnect abort. |
| **Strict Env & Redaction** | [env.ts](src/server/config/env.ts) fails fast on weak/placeholder secrets (`< 64` chars, low entropy, `change_me`, `tiger`), invalid `TRUST_PROXY`, non-HTTPS origins, or undersized pool limits. Pino logs redact sensitive response fields (`{ statusCode }` only), and Oracle errors never leak raw SQL to users. |

---

## RBAC Roles &amp; Permissions

Seeded idempotently by [S0001__roles_permissions.sql](database/seeds/S0001__roles_permissions.sql) (**17 permissions**, **4 system roles**):

| Role | Code | Perms | Summary |
| :--- | :--- | :---: | :--- |
| **System Administrator** | `SYS_ADMIN` | `17` | Full platform access including users, roles, AD group mappings, settings, audit, dashboards, data sources, and `report.access.all`. |
| **Report Administrator** | `REPORT_ADMIN` | `11` | `datasource.manage`, `report.create`, `report.edit.any`, `report.publish`, `report.archive`, `report.permission.manage`, `report.run`, `template.manage.own`, `execution.view.all`, `execution.cancel.all`, `admin.surface`. *(Excludes `report.access.all`.)* |
| **Standard User** | `USER` | `2` | `report.run`, `template.manage.own`. Home page scoped to Reports, My Templates, and Execution History. |
| **Auditor** | `AUDITOR` | `2` | Read-only `audit.view` and `execution.view.all`. *(Excludes `admin.surface`.)* |

Default report categories seeded by [S0003__report_categories.sql](database/seeds/S0003__report_categories.sql): `GENERAL`, `OPERATIONS`, `FINANCE`, `COMPLIANCE`.

---

## Quick Start

### Prerequisites

- **Node.js `26.x LTS`** (`>=26.0.0`, tested on `v26.15.1` / `npm 11.21.3`)
- **Oracle Database** `19c`, `21c`, or `XE` (`ORCLPDB1` / `XEPDB1`)
- **Active Directory** reachable over **LDAPS (TCP 636)** with Root/Issuing CA PEM *(production)*

<details>
<summary><strong>🧪 Local Development Setup</strong></summary>

<br />

```powershell
# 1. Clone and install dependencies
git clone https://github.com/Tanveer120/DataZen_V2.git
cd DataZen_V2
npm ci

# 2. Configure environment
Copy-Item .env.example .env

# Generate two distinct 64-char hex secrets (SESSION_SECRET & DOWNLOAD_TOKEN_SECRET)
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$b1 = New-Object byte[] 32; $rng.GetBytes($b1); -join ($b1 | ForEach-Object { "{0:x2}" -f $_ })
$b2 = New-Object byte[] 32; $rng.GetBytes($b2); -join ($b2 | ForEach-Object { "{0:x2}" -f $_ })

# 3. Provision local dev directory (loopback HTTP only; never commit config/dev-users.json)
Copy-Item config/dev-users.example.json config/dev-users.json

# 4. Run database migrations & seeds (V0001-V0021, S0001, S0003)
npm run migrate:status
npm run migrate

# 5. Start dev server (tsx watch + Tailwind watch)
npm run dev
```

Open **http://127.0.0.1:3000/login** — health probes are at `/api/health` and `/api/ready`.  
Full local guide: [installation_guide.md](installation_guide.md).

</details>

<details>
<summary><strong>🏢 Production Windows Server Deployment</strong></summary>

<br />

```powershell
# On build machine: compile and package clean release ZIP (zero secrets)
npm ci
npm run build
node scripts/package-release.mjs
# Outputs: release\datazen-v2.zip

# On target Windows Server (extracted to C:\DataZen\app with C:\DataZen\config\.env):
cd C:\DataZen\app
npm ci --omit=dev

# Run checksum-verified migrations & seeds using compiled dist/
node --env-file=C:\DataZen\config\.env dist\database\migrate.js --status
node --env-file=C:\DataZen\config\.env dist\database\migrate.js

# Bootstrap initial SYS_ADMIN AD group mapping
$env:AD_GROUP_SID = "S-1-5-21-XXXXXXXXXX-XXXXXXXXXX-XXXXXXXXXX-XXXX"
$env:AD_GROUP_NAME = "DataZen-SysAdmins"
node --env-file=C:\DataZen\config\.env dist\scripts\bootstrap-ad-group.js

# Start persistently with PM2 (Nginx terminates TLS on :443 -> 127.0.0.1:3000)
pm2 start C:\DataZen\app\deploy\ecosystem.config.cjs
pm2 save
```

> After running `migrate.js`, grant `SELECT, INSERT, DELETE` and synonyms on `DZAPP.DZ_TMP_TEXT`, `DZAPP.DZ_TMP_NUMBER`, and `DZAPP.DZ_TMP_DATE` to `DZ_RPT_READER`.

Complete step-by-step guides: [setup_guide.md](setup_guide.md) &amp; [deployment_steps.txt](deployment_steps.txt).

</details>

---

## Database Overview

DataZen manages **31 Oracle tables** in `DZAPP` (`27` base tables + `3` Global Temporary Tables + `DZ_SCHEMA_MIGRATIONS` ledger), **1** `ACCESSIBLE BY`-restricted PL/SQL package (`DZ_IMMUTABILITY_CTX`), and **5** compound immutability triggers (`DZ_RV_IMMUTABLE_TRG`, `DZ_RCOL_IMMUTABLE_TRG`, `DZ_RFF_IMMUTABLE_TRG`, `DZ_RPARAM_IMMUTABLE_TRG`, `DZ_RFO_IMMUTABLE_TRG`).

| Domain | Migrations | Tables |
| :--- | :--- | :--- |
| **Identity, RBAC &amp; Auth** | `V0001`, `V0016`, `V0017` | `DZ_USERS`, `DZ_ROLES`, `DZ_PERMISSIONS`, `DZ_ROLE_PERMISSIONS`, `DZ_USER_ROLE_OVERRIDES`, `DZ_AD_GROUP_ROLE_MAPPINGS`, `DZ_USER_SESSIONS`, `DZ_LOGIN_ATTEMPTS`, `DZ_CONSUMED_DOWNLOAD_TOKENS` |
| **Data Sources** | `V0002` | `DZ_DATA_SOURCES`, `DZ_DATA_SOURCE_COLUMNS` |
| **Reports &amp; Versioning** | `V0003`, `V0004`, `V0011`, `V0012`, `V0015`, `V0018`–`V0021` | `DZ_REPORT_CATEGORIES`, `DZ_REPORTS`, `DZ_REPORT_VERSIONS`, `DZ_REPORT_COLUMNS`, `DZ_REPORT_FILTER_FIELDS`, `DZ_REPORT_FILTER_OPERATORS`, `DZ_REPORT_PARAMETERS` |
| **Permissions &amp; Templates** | `V0005`, `V0006` | `DZ_REPORT_PERMISSIONS`, `DZ_REPORT_COLUMN_RESTRICTIONS`, `DZ_REPORT_TEMPLATES`, `DZ_REPORT_FAVORITES` |
| **Executions, Audit &amp; Ops** | `V0007`–`V0010`, `V0013`, `V0014`, `V0021` | `DZ_REPORT_EXECUTIONS`, `DZ_AUDIT_EVENTS`, `DZ_APPLICATION_SETTINGS`, `DZ_DASHBOARDS`, `DZ_DASHBOARD_CARDS`, `DZ_TMP_TEXT`, `DZ_TMP_NUMBER`, `DZ_TMP_DATE`, `DZ_SCHEMA_MIGRATIONS` |

---

## Routes &amp; APIs

| Area | Key Routes |
| :--- | :--- |
| **Auth &amp; Health** | `GET /login`, `POST /auth/login`, `GET /auth/refresh`, `POST /auth/logout`, `GET /api/v1/auth/me`, `GET /api/v1/auth/status`, `GET /api/health`, `GET /api/ready` |
| **Reports &amp; Builders** | `GET /reports`, `GET/POST /reports/new`, `GET /reports/:reportId/build-sql`, `GET /reports/:reportId/build-visual`, `POST /reports/:reportId/versions/:versionId/{describe,test,sql/save}` |
| **Runner &amp; Exports** | `GET /reports/:reportId/run`, `POST /reports/:reportId/execute`, `GET /exports/download`, `POST /api/v1/executions/:execId/cancel`, `DELETE /api/v1/inputs/:ref` |
| **Workspace** | `GET /browse`, `GET /browse/:sourceId`, `GET /templates`, `GET /executions`, `GET/POST /dashboards`, `GET /dashboards/:dashboardId` |
| **Administration** | `/admin/users`, `/admin/roles`, `/admin/directory`, `/admin/datasources`, `/admin/reports`, `/admin/signins`, `/admin/audit`, `/admin/executions`, `/admin/settings`, `/admin/system` |

---

## Project Structure

```text
DataZen-v2/
├── config/                     # dev-users.example.json (dev-users.json is gitignored)
├── database/
│   ├── migrations/             # V0001__create_identity.sql … V0021__phase9_prod_hardening.sql
│   ├── seeds/                  # S0001__roles_permissions.sql, S0003__report_categories.sql
│   ├── scripts/                # v1 → v2 migration & user reconciliation scripts
│   └── migrate.ts              # SHA-256 checksum migrator with DBMS_LOCK / sentinel lock
├── deploy/
│   ├── ecosystem.config.cjs    # PM2 config (Node 26, --max-http-header-size=131072)
│   ├── healthcheck.ts          # Readiness probe script for Task Scheduler
│   ├── nginx-intranet.conf     # TLS reverse proxy config (proxy_buffering off)
│   └── windows-hardening-and-tls.md
├── docs/
│   ├── assets/banner.svg       # README hero banner
│   └── cutover-runbook.md      # Production cutover runbook
├── public/                     # Compiled assets, self-hosted Poppins fonts & client bundles
├── scripts/                    # bootstrap-ad-group, retention, load-test, package-release
├── src/
│   ├── api/                    # JSON execution & cancellation APIs
│   ├── server/
│   │   ├── auth/               # AD LDAPS adapter, SID resolver, JWT, cookies, RBAC perms
│   │   ├── config/             # Strict Zod env validation & Pino logger
│   │   ├── db/                 # Dual Oracle pools, GTT helpers, error mapper
│   │   ├── domain/             # SQL sandbox, allowlist, compiler, filters, visual, SVG charts
│   │   ├── middleware/         # Auth, CSRF, rate limiter, flash, requestId, error handler
│   │   ├── repositories/       # Oracle data access repositories
│   │   └── services/           # Runner, streaming export, audit files, lifecycle, settings
│   └── web/                    # Client bundles, Express routes, Tailwind styles, @kitajs/html views
└── tests/                      # 37 Vitest unit/security files + Playwright E2E specs
```

---

## npm Scripts

| Script | Description |
| :--- | :--- |
| `npm run dev` | Run `tsx watch src/server.ts` alongside Tailwind CSS `--watch` |
| `npm run build` | Build Tailwind CSS, esbuild client bundles, and `tsc` server output (`dist/`) |
| `npm run build:css` | Minify `src/web/styles/app.css` → `public/css/app.css` |
| `npm run build:client` | Bundle & minify `sql-editor.ts`, `visual-builder.ts`, and `notifications.ts` |
| `npm run build:server` | Compile TypeScript server, migrations, scripts, and deploy utilities to `dist/` |
| `npm run typecheck` | Run strict TypeScript typechecking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint with architectural boundary enforcement (`src` & `tests`) |
| `npm test` | Run the Vitest test suite (`37` files / `166` tests) |
| `npm run migrate` | Apply pending SQL migrations & seeds (`migrate:status` to inspect) |
| `npm start` | Start production server (`node --max-http-header-size=131072 dist/src/server.js`) |

---

## Testing &amp; Verification

Verified on **Node.js `v26.15.1`** (`npm 11.21.3`, ABI `147`, `@types/node@^26.6.12`):

- `npm run typecheck` — **passed** (`0` errors)
- `npm run lint` — **passed** (`0` errors / warnings)
- `npm run build` — **passed** (CSS, client bundles, `tsc`)
- `npm test` — **37 / 37 test files passed · 166 / 166 tests passed**
- `node --throw-deprecation` imports (`express`, `oracledb`, `ldapts`, `exceljs`, `pino`) — **zero deprecation warnings**
- `node scripts/package-release.mjs` — produces clean `release/datazen-v2.zip` with zero secret leaks
- Live Oracle XE smoke check — pool init, `/api/health` (`200`), `/api/ready` (`200`), `/login` (`200`), `/api/v1/auth/me` (`401`)

---

## Documentation Hub

| Guide | Purpose |
| :--- | :--- |
| [installation_guide.md](installation_guide.md) | Fast local development setup on a new workstation |
| [setup_guide.md](setup_guide.md) | Concise production setup guide (Oracle, AD LDAPS, `.env`, PM2, Task Scheduler) |
| [deployment_steps.txt](deployment_steps.txt) | Full step-by-step Windows Server / office-LAN runbook with consolidated SQL DDL for all 31 tables &amp; troubleshooting |
| [tech_stack.md](tech_stack.md) | Complete inventory of every tool, library, version, and feature |
| [deploy/windows-hardening-and-tls.md](deploy/windows-hardening-and-tls.md) | Windows Server ACL, TLS, and scheduled task hardening notes |
| [docs/cutover-runbook.md](docs/cutover-runbook.md) | v1 (`RPTAPP`) → v2 (`DZAPP`) production cutover checklist |

---

<div align="center">

<sub>Built for fast, secure, intranet-ready Oracle analytics · <strong>DataZen Analytics v2</strong></sub>

<br />

<a href="#top">⬆️ Back to top</a>

</div>
