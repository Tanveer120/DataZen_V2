# DataZen v2 — Production Setup Guide

This guide provides step-by-step instructions to deploy **DataZen v2** in a production environment: provisioning the Oracle Database schema and tables, configuring Active Directory (LDAPS) authentication and group-to-role mappings, building the application, terminating TLS, and hardening the Windows host.

---

## 1. Prerequisites & Target Architecture

Ensure the following are available before starting:

- **Runtime:** Node.js **22.x** or higher and `npm`
- **Database:** Oracle Database **19c / 21c / XE** (Pluggable Database service, e.g., `ORCLPDB1` or `XEPDB1`) with DBA access (`SYS` / `SYSTEM`) for initial schema creation
- **Directory:** Active Directory Domain Controllers reachable over **LDAPS (TCP 636)** from the DataZen server, plus the corporate Root/Issuing CA certificate in PEM format
- **Reverse Proxy:** Nginx (recommended, see [deploy/nginx-intranet.conf](deploy/nginx-intranet.conf)) or IIS ARR for HTTPS termination on port `443`
- **Process Manager:** PM2 (see [deploy/ecosystem.config.cjs](deploy/ecosystem.config.cjs)) or Windows Service (NSSM)

Recommended production directory layout on Windows Server:

```text
C:\DataZen\
├── app\       # Built DataZen application (dist/, public/, database/, scripts/, node_modules/)
├── config\    # .env and corp-root-ca.pem (restricted ACLs)
├── certs\     # TLS certificates (if local to server)
└── logs\      # Application & PM2 logs
```

---

## 2. Step 1 — Provision the Oracle Database Schema (`DZAPP`)

DataZen v2 stores its metadata, RBAC, sessions, audit trail, and execution logs in a dedicated Oracle schema (recommended: `DZAPP`).

### 2.1 Create the `DZAPP` User & Grant Privileges

Connect to the target PDB as `SYSDBA` using SQL*Plus or SQLcl:

```sql
sqlplus sys/<sys_password>@<oracle_host>:1521/<pdb_service> as sysdba
```

Run the following SQL:

```sql
-- 1. Create dedicated DataZen application schema
CREATE USER DZAPP IDENTIFIED BY "<STRONG_ORACLE_PASSWORD>"
  DEFAULT TABLESPACE USERS
  TEMPORARY TABLESPACE TEMP
  QUOTA UNLIMITED ON USERS;

-- 2. Grant required privileges for migrations, tables, views, triggers, and sessions
GRANT CREATE SESSION TO DZAPP;
GRANT CREATE TABLE TO DZAPP;
GRANT CREATE VIEW TO DZAPP;
GRANT CREATE SEQUENCE TO DZAPP;
GRANT CREATE TRIGGER TO DZAPP;
GRANT CREATE PROCEDURE TO DZAPP;
GRANT CREATE SYNONYM TO DZAPP;
```

### 2.2 Grant Read-Only Access to Business Data Sources

DataZen queries business tables and views using the `DZAPP` connection pool (via read-only transactions). Grant `SELECT` only on the specific views or tables that DataZen admins will register as Data Sources:

```sql
-- Example: granting read-only access from a business schema (e.g. RPTAPP or ERP)
GRANT SELECT ON RPTAPP.GENMST_CUSTOMER TO DZAPP;
GRANT SELECT ON RPTAPP.GEN_PROP_INFORMATION TO DZAPP;
```

> **Security Note:** Never grant `SELECT ANY TABLE`, `DBA`, or DML (`INSERT`/`UPDATE`/`DELETE`) privileges on business schemas to `DZAPP`.

---

## 3. Step 2 — Configure Production Environment (`.env`)

Copy `.env.example` to `C:\DataZen\config\.env` (or `.env` in the app root if running migrations directly from the app folder):

```powershell
Copy-Item .env.example C:\DataZen\config\.env
```

### 3.1 Generate Cryptographic Secrets

`SESSION_SECRET` and `DOWNLOAD_TOKEN_SECRET` **must** each be at least **64 characters**, **must be different** from one another, and **must not** contain placeholder text (`replace_with`). Generate two distinct 64-character hex keys in PowerShell:

```powershell
-join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Minimum 0 -Maximum 256) })
-join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Minimum 0 -Maximum 256) })
```

### 3.2 Production `.env` Template

Update `C:\DataZen\config\.env` with your production values:

```env
# ── Environment ────────────────────────────────────────────────────────────
NODE_ENV=production
APP_NAME=DataZen
APP_TIMEZONE=Asia/Kolkata
APP_BASE_URL=https://datazen.corp.local
LOG_LEVEL=info
LOG_DIR=C:\DataZen\logs
LOG_SQL=false

# ── HTTP ───────────────────────────────────────────────────────────────────
PORT=3000
HOST=127.0.0.1
CORS_ORIGINS=https://datazen.corp.local
TRUST_PROXY=true
SHUTDOWN_GRACE_MS=20000

# ── Oracle ─────────────────────────────────────────────────────────────────
ORACLE_HOST=oracle-prod.corp.local
ORACLE_PORT=1521
ORACLE_SERVICE=ORCLPDB1
ORACLE_USER=DZAPP
ORACLE_PASSWORD=<STRONG_ORACLE_PASSWORD>
ORACLE_CLIENT_MODE=thin
ORACLE_POOL_MIN=2
ORACLE_POOL_MAX=20
ORACLE_POOL_INCREMENT=1
ORACLE_POOL_TIMEOUT_SEC=120
ORACLE_QUEUE_TIMEOUT_MS=15000
ORACLE_PING_INTERVAL_SEC=60
ORACLE_STMT_CACHE_SIZE=40
ORACLE_FETCH_ARRAY_SIZE=200
ORACLE_METADATA_RESERVE=5

# ── Active Directory (LDAPS) ───────────────────────────────────────────────
LDAP_ENABLED=true
LDAP_URL=ldaps://dc01.corp.local:636,ldaps://dc02.corp.local:636
AD_TLS_CA_PATH=C:\DataZen\config\corp-root-ca.pem
LDAP_CONNECT_TIMEOUT_MS=5000
LDAP_OPERATION_TIMEOUT_MS=8000
LDAP_BIND_DN=CN=svc-datazen,OU=Service Accounts,DC=corp,DC=local
LDAP_BIND_PASSWORD=<SVC_ACCOUNT_PASSWORD>
LDAP_USER_SEARCH_BASE=DC=corp,DC=local
LDAP_USER_FILTER=(objectClass=user)(objectCategory=person)
LDAP_REQUIRE_ENTITLEMENT=true

# ── Authentication & Tokens ────────────────────────────────────────────────
SESSION_SECRET=<64_HEX_CHAR_SECRET_1>
SESSION_ACCESS_TTL_SEC=900
SESSION_REFRESH_TTL_SEC=28800
SESSION_ABSOLUTE_TTL_SEC=43200
DOWNLOAD_TOKEN_SECRET=<64_HEX_CHAR_SECRET_2>
DOWNLOAD_TOKEN_TTL_SEC=60

# ── Execution Limits ───────────────────────────────────────────────────────
DEFAULT_PAGE_SIZE=50
MAX_PAGE_SIZE=500
MAX_ROWS_GRID=10000
MAX_ROWS_EXPORT=500000
QUERY_TIMEOUT_SEC=120
EXPORT_TIMEOUT_SEC=900
MAX_CONCURRENT_EXECUTIONS=10
MAX_CONCURRENT_EXECUTIONS_PER_USER=2
MAX_CONCURRENT_EXPORTS=3
MAX_OUTPUT_COLUMNS=60
MAX_FILTER_NODES=100
MAX_FILTER_DEPTH=5
SLOW_EXECUTION_MS=10000

# ── Rate Limits ────────────────────────────────────────────────────────────
RATE_LIMIT_GLOBAL_PER_MIN=600
RATE_LIMIT_LOGIN_PER_IP_PER_5MIN=20
```

### 3.3 Startup Validation Rules Enforced by `src/server/config/env.ts`

DataZen validates `.env` at startup and will exit immediately if any of these fail in `NODE_ENV=production`:
- `ORACLE_POOL_MAX` must be **strictly greater than** `MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE` (e.g., `20 > 10 + 5`).
- `MAX_ROWS_EXPORT >= MAX_ROWS_GRID` and `MAX_PAGE_SIZE <= MAX_ROWS_GRID`.
- `SESSION_SECRET` and `DOWNLOAD_TOKEN_SECRET` must each be at least 64 chars, distinct, and free of `replace_with`.
- `CORS_ORIGINS` must **not** be `*`.
- When `LDAP_ENABLED=true`:
  - `LDAP_URL` must use `ldaps://` (comma-separated failover URLs are supported).
  - `LDAP_USER_SEARCH_BASE` must be non-empty.
  - `AD_TLS_CA_PATH` must point to an existing PEM file on disk.

---

## 4. Step 3 — Run Database Migrations & Create All Tables

DataZen uses `database/migrate.ts`, which tracks applied scripts in `DZ_SCHEMA_MIGRATIONS` using SHA-256 checksums and an advisory lock row (`__LOCK__`).

### 4.1 Install Dependencies & Run Migrations

From `C:\DataZen\app` (make sure `.env` is present in the working directory or loaded into environment variables):

```powershell
npm ci
npm run migrate:status
npm run migrate
```

This runs all migrations (`V0001` through `V0015`) and idempotent seeds (`S0001`, `S0003`).

### 4.2 Tables & Database Objects Created

| Migration | Objects Created | Purpose |
|---|---|---|
| `V0001__create_identity.sql` | `DZ_USERS`, `DZ_ROLES`, `DZ_PERMISSIONS`, `DZ_ROLE_PERMISSIONS`, `DZ_USER_ROLE_OVERRIDES`, `DZ_AD_GROUP_ROLE_MAPPINGS`, `DZ_USER_SESSIONS`, `DZ_LOGIN_ATTEMPTS` | AD-backed users, RBAC roles/permissions, SID-to-role mappings, refresh sessions, login audit/throttling |
| `V0002__create_data_sources.sql` | `DZ_DATA_SOURCES`, `DZ_DATA_SOURCE_COLUMNS` | Registered Oracle views/tables and introspected column metadata |
| `V0003__create_reports.sql` | `DZ_REPORT_CATEGORIES`, `DZ_REPORTS`, `DZ_REPORT_VERSIONS` | Report catalog, categories, and versioned report definitions |
| `V0004__create_report_version_details.sql` | `DZ_REPORT_COLUMNS`, `DZ_REPORT_FILTER_FIELDS`, `DZ_REPORT_FILTER_OPERATORS`, `DZ_REPORT_PARAMETERS` | Per-version output columns, filterable fields, allowed operators, and SQL bind parameters |
| `V0005__create_report_permissions.sql` | `DZ_REPORT_PERMISSIONS`, `DZ_REPORT_COLUMN_RESTRICTIONS` | Per-report user/role grants and restricted column rules |
| `V0006__create_templates.sql` | `DZ_REPORT_TEMPLATES`, `DZ_REPORT_FAVORITES` | User-saved filter/parameter templates and favorite reports |
| `V0007__create_executions.sql` | `DZ_REPORT_EXECUTIONS` | Report execution history, row counts, durations, status, and audit file metadata |
| `V0008__create_audit_events.sql` | `DZ_AUDIT_EVENTS` | Immutable security & administrative audit trail |
| `V0009__create_application_settings.sql` | `DZ_APPLICATION_SETTINGS` | Runtime application settings (e.g., maintenance mode, retention days) |
| `V0010__create_gtts.sql` | `DZ_TMP_TEXT`, `DZ_TMP_NUMBER`, `DZ_TMP_DATE` | Global Temporary Tables for large multi-value IN-list bind sets |
| `V0011__create_immutability_triggers.sql` | `DZ_RV_IMMUTABLE_TRG` | Prevents modification of published report versions |
| `V0012__create_performance_indexes.sql` | `DZ_RPT_NAME_IX`, `DZ_RV_RPT_STATUS_IX`, `DZ_RPERM_GRANTEE_IX` | Query indexes for report library and permission lookups |
| `V0013__create_audit_and_settings_indexes.sql` | `DZ_AUDIT_OCCURRED_IX`, `DZ_AUDIT_TYPE_IX`, `DZ_AUDIT_ACTOR_IX`, `DZ_AUDIT_TARGET_IX`, `DZ_EXEC_CREATED_STAT_IX` | Query indexes for Audit & Execution logs |
| `V0014__create_dashboards.sql` | `DZ_DASHBOARDS`, `DZ_DASHBOARD_CARDS` | Admin dashboards and pinned KPI/chart cards |
| `V0015__add_report_export_and_viz_settings.sql` | Alters `DZ_REPORT_VERSIONS` | Export format and chart visualization configuration |

### 4.3 Seeded System Roles (`S0001__roles_permissions.sql`)

| Role Code | Purpose |
|---|---|
| `SYS_ADMIN` | Full access to all 15 permissions (Users, Roles, AD Groups, Data Sources, Reports, Settings, Audit, Dashboards) |
| `REPORT_ADMIN` | Manage data sources, create/edit/publish/archive reports, manage report permissions, view all executions |
| `USER` | Standard user: run permitted reports (`report.run`) and manage own templates (`template.manage.own`) |
| `AUDITOR` | Read-only access to audit trail and all executions (`audit.view`, `execution.view.all`, `admin.surface`) |

---

## 5. Step 4 — Connect Active Directory (LDAPS) & Map Users

### 5.1 Prepare Active Directory Objects

1. **Create a Bind Service Account** in AD (e.g., `CN=svc-datazen,OU=Service Accounts,DC=corp,DC=local`):
   - Standard domain user (no Domain Admin privileges required).
   - Configure password not to expire (or manage via gMSA / scheduled rotation) and disable interactive logon.
   - Needs read access to user objects (`sAMAccountName`, `userPrincipalName`, `displayName`, `mail`, `department`, `title`, `objectGUID`, `objectSid`, `userAccountControl`, `tokenGroups`).
2. **Create AD Security Groups** for DataZen roles, for example:
   - `DataZen-SysAdmins` → maps to `SYS_ADMIN`
   - `DataZen-ReportAdmins` → maps to `REPORT_ADMIN`
   - `DataZen-Users` → maps to `USER`
   - `DataZen-Auditors` → maps to `AUDITOR`
3. **Retrieve each group's SID (`objectSid`)** from PowerShell on a domain-joined machine:
   ```powershell
   Get-ADGroup -Identity "DataZen-SysAdmins" | Select-Object Name, DistinguishedName, SID
   Get-ADGroup -Identity "DataZen-Users" | Select-Object Name, DistinguishedName, SID
   ```

### 5.2 Export & Trust the AD CA Certificate

1. Obtain your Active Directory Root CA (and issuing CA chain, if applicable) in Base-64 PEM format and save it to `C:\DataZen\config\corp-root-ca.pem`.
   - If you have a `.cer` (DER) file, convert it with OpenSSL:
     ```powershell
     openssl x509 -inform der -in corp-root-ca.cer -out C:\DataZen\config\corp-root-ca.pem
     ```
2. Verify LDAPS connectivity from the DataZen server to each Domain Controller on port `636`:
   ```powershell
   Test-NetConnection -ComputerName dc01.corp.local -Port 636
   ```

### 5.3 How AD Authentication Works in DataZen

When a user signs in on `/login`:
1. **Pre-bind throttle:** After 5 failed attempts in 15 minutes for a username, DataZen returns `429` (`AUTH_THROTTLED`) without querying AD (prevents AD account lockout DoS).
2. **Service search:** DataZen binds with `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` and searches `LDAP_USER_SEARCH_BASE` for `(&<LDAP_USER_FILTER>(|(sAMAccountName=<user>)(userPrincipalName=<user>)))`.
3. **Account status checks:** Inspects `userAccountControl` and `msDS-User-Account-Control-Computed` to reject disabled (`533`), locked (`775`), or expired-password (`532`) accounts.
4. **Password verification:** Performs a dedicated short-lived LDAP bind as the user's `distinguishedName` + entered password.
5. **Transitive group resolution:** Queries `tokenGroups` on the user's DN (resolves nested AD security groups automatically).
6. **User provisioning & entitlement check:** Upserts the user into `DZ_USERS` (keyed by AD `objectGUID`), resolves roles from `DZ_AD_GROUP_ROLE_MAPPINGS` + `DZ_USER_ROLE_OVERRIDES`, and if `LDAP_REQUIRE_ENTITLEMENT=true`, rejects users with zero mapped roles (`AUTH_NOT_ENTITLED`).

### 5.4 Bootstrap the Initial `SYS_ADMIN` AD Group

Before the first admin logs in, seed the `SYS_ADMIN` AD group mapping into `DZ_AD_GROUP_ROLE_MAPPINGS`:

```powershell
$env:AD_GROUP_SID = "S-1-5-21-XXXXXXXXXX-XXXXXXXXXX-XXXXXXXXXX-XXXX"
$env:AD_GROUP_NAME = "DataZen-SysAdmins"
$env:AD_GROUP_DN = "CN=DataZen-SysAdmins,OU=Groups,DC=corp,DC=local"
npx tsx scripts/bootstrap-ad-group.ts
```

### 5.5 Map Remaining Groups in the Admin UI

1. Sign in at `https://datazen.corp.local/login` with an AD user who is a member of `DataZen-SysAdmins`.
2. Navigate to **Administration → Users & Roles → AD Groups** (`/admin/ad-groups`).
3. Map `DataZen-Users` → `USER`, `DataZen-ReportAdmins` → `REPORT_ADMIN`, and `DataZen-Auditors` → `AUDITOR` using their group SIDs.
4. *(Optional)* Per-report access can be restricted in **Administration → Manage Reports** (`DZ_REPORT_PERMISSIONS`).

---

## 6. Step 5 — Build, Harden & Run in Production

### 6.1 Build the Application

```powershell
npm run build
```

This compiles Tailwind CSS (`public/css/app.css`), client bundles (`public/js/*.js`), and TypeScript server code (`dist/`).

### 6.2 Windows Service Account & Directory Hardening

Create a dedicated low-privilege Windows/AD service account (e.g., `CORP\svc_datazen`) with `SeDenyInteractiveLogonRight` and restrict file permissions:

```powershell
icacls "C:\DataZen\config\.env" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)"
icacls "C:\DataZen\config\corp-root-ca.pem" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)"
icacls "C:\DataZen\logs" /grant "CORP\svc_datazen:(OI)(CI)(M)"
Add-MpPreference -ExclusionPath "C:\DataZen\logs"
```

### 6.3 Configure Nginx Reverse Proxy (HTTPS Termination)

Use [deploy/nginx-intranet.conf](deploy/nginx-intranet.conf) so Nginx listens on `443` and proxies to `http://127.0.0.1:3000`:
- Keep `proxy_buffering off;` and `proxy_request_buffering off;` so large XLSX streaming exports and SSE progress do not stall.
- Keep `proxy_read_timeout 900s;` to match `EXPORT_TIMEOUT_SEC=900`.
- Keep `TRUST_PROXY=true` in `.env` so rate limiting and audit IP logging use `X-Forwarded-For`.

### 6.4 Start & Persist with PM2

Verify paths in [deploy/ecosystem.config.cjs](deploy/ecosystem.config.cjs) (`cwd: "C:\\DataZen\\app"`, `--env-file=C:\DataZen\config\.env`), then start:

```powershell
pm2 start C:\DataZen\app\deploy\ecosystem.config.cjs
pm2 save
```

> **Note:** Always start Node with `--max-http-header-size=2097152` (already configured in `package.json` and `deploy/ecosystem.config.cjs`).

### 6.5 Configure Scheduled Maintenance Tasks

Register the healthcheck and nightly retention cleanup tasks in Windows Task Scheduler:

```powershell
# Healthcheck every 5 minutes
schtasks /Create /TN "DataZen-Healthcheck" /TR "node C:\DataZen\app\dist\deploy\healthcheck.js" /SC MINUTE /MO 5 /RU "CORP\svc_datazen" /F

# Nightly retention cleanup at 02:00
schtasks /Create /TN "DataZen-Retention" /TR "npx tsx C:\DataZen\app\scripts\retention.ts" /SC DAILY /ST 02:00 /RU "CORP\svc_datazen" /F
```

Additionally, admins can configure **Execution Audit File Retention Days** and manually purge audit input/output files by date under **Administration → Audit & Ops**.

---

## 7. Step 6 — Post-Deploy Verification & Troubleshooting

### 7.1 Verification Checklist

1. **Health endpoints:**
   - `GET https://datazen.corp.local/api/health` returns `{"status":"ok"}`.
   - `GET https://datazen.corp.local/api/ready` returns `{"ready":true}`.
2. **Admin sign-in:** Log in as a `DataZen-SysAdmins` user; confirm **Dashboard** and **Administration** appear.
3. **Data Source setup:** Register an Oracle view/table under **Administration → Data Sources**, click **Register & Introspect**, and verify columns populate.
4. **Standard user test:** Log in as a `DataZen-Users` member; confirm **Home** shows **Reports**, **My Templates**, and **Execution History** (without Admin/Dashboard options), and verify running a permitted report and exporting XLSX succeeds.

### 7.2 Common Issues

| Symptom / Error | Cause | Resolution |
|---|---|---|
| Startup fails: `AD_TLS_CA_PATH must point to an existing CA certificate` | Missing or wrong PEM path when `NODE_ENV=production` and `LDAP_ENABLED=true` | Verify `AD_TLS_CA_PATH` points to the readable PEM file |
| Startup fails: `ORACLE_POOL_MAX must be greater than MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE` | Pool max too small for execution concurrency + metadata reserve | Increase `ORACLE_POOL_MAX` (e.g. `20` when concurrency is `10` and reserve is `5`) |
| Login returns `AUTH_NOT_ENTITLED` | User authenticated in AD, but none of their `tokenGroups` SIDs are mapped in `DZ_AD_GROUP_ROLE_MAPPINGS` | Map their AD group SID in `/admin/ad-groups` or run `scripts/bootstrap-ad-group.ts` |
| Login returns `AUTH_DIRECTORY_AMBIGUOUS` | Multiple AD objects matched `sAMAccountName` or `userPrincipalName` | Narrow `LDAP_USER_SEARCH_BASE` or fix duplicate AD attributes |
| `ORA-00942: table or view does not exist` on Data Source introspection | `DZAPP` lacks `SELECT` privilege on the target schema's table/view | Run `GRANT SELECT ON <SCHEMA>.<OBJECT> TO DZAPP;` |
