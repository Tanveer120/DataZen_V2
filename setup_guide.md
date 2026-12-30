# DataZen v2 — Production Setup Guide

This guide provides step-by-step instructions to deploy **DataZen v2** in a production environment: provisioning the Oracle Database schema and tables, configuring Active Directory (LDAPS) authentication and group-to-role mappings, building and packaging the application, terminating TLS, and hardening the Windows host.

> For the extended Windows Server / office-LAN walkthrough (including consolidated raw SQL DDL for all 31 tables, Active Directory diagnostic sub-codes, backup/upgrade/cutover procedures, and full troubleshooting), see [deployment_steps.txt](deployment_steps.txt).

---

## 1. Prerequisites & Target Architecture

Ensure the following are available before starting:

- **Runtime:** Node.js **26.x LTS** (`>=26.0.0`) and `npm`
- **Database:** Oracle Database **19c / 21c / XE** (Pluggable Database service, e.g., `ORCLPDB1` or `XEPDB1`) with DBA access (`SYS` / `SYSTEM`) for initial schema creation
- **Directory:** Active Directory Domain Controllers reachable over **LDAPS (TCP 636)** from the DataZen server, plus the corporate Root/Issuing CA certificate in PEM format
- **Reverse Proxy:** Nginx (recommended, see [deploy/nginx-intranet.conf](deploy/nginx-intranet.conf)) or IIS ARR for HTTPS termination on port `443`
- **Process Manager:** PM2 (see [deploy/ecosystem.config.cjs](deploy/ecosystem.config.cjs)) or Windows Service (NSSM)

Recommended production directory layout on Windows Server:

```text
C:\DataZen\
├── app\       # Deployed DataZen release (dist/, public/, database/, scripts/, node_modules/)
├── config\    # .env and corp-root-ca.pem (restricted ACLs)
├── certs\     # TLS certificates (if local to server)
└── logs\      # Application, PM2 logs & audit-artifacts\
```

---

## 2. Step 1 — Provision Oracle Database Users (`DZAPP` & `DZ_RPT_READER`)

DataZen v2 stores its metadata, RBAC, sessions, audit trail, and execution logs in a dedicated Oracle schema (recommended: `DZAPP`), and executes user report queries through a separate least-privilege reader schema (`DZ_RPT_READER`).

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

-- 2. Grant required privileges for migrations, tables, views, triggers, packages, and sessions
GRANT CREATE SESSION TO DZAPP;
GRANT CREATE TABLE TO DZAPP;
GRANT CREATE VIEW TO DZAPP;
GRANT CREATE SEQUENCE TO DZAPP;
GRANT CREATE TRIGGER TO DZAPP;
GRANT CREATE PROCEDURE TO DZAPP;
GRANT CREATE SYNONYM TO DZAPP;

-- 3. Recommended: enables native advisory locking during migrate.js
--    (otherwise migrate.js emits a harmless warning and falls back to a sentinel-row lock)
GRANT EXECUTE ON SYS.DBMS_LOCK TO DZAPP;
```

### 2.2 Grant Read-Only Access to Business Data Sources

Grant `SELECT` only on the specific business views or tables that DataZen admins will register as Data Sources (for introspection by `DZAPP`):

```sql
-- Example: granting read-only access from a business schema (e.g. RPTAPP or ERP)
GRANT SELECT ON RPTAPP.GENMST_CUSTOMER TO DZAPP;
GRANT SELECT ON RPTAPP.GEN_PROP_INFORMATION TO DZAPP;
```

> **Security Note:** Never grant `SELECT ANY TABLE`, `DBA`, or DML (`INSERT`/`UPDATE`/`DELETE`) privileges on business schemas to `DZAPP`.

### 2.3 Create the Sandboxed Report Reader (`DZ_RPT_READER`) — Recommended

To isolate report queries, exports, previews, and data-browsing from application metadata tables (`DZ_USERS`, `DZ_USER_SESSIONS`, `DZ_AUDIT_EVENTS`), create a dedicated least-privilege Oracle user (`DZ_RPT_READER`) and configure `ORACLE_REPORT_USER` / `ORACLE_REPORT_PASSWORD`:

```sql
-- 1. Create least-privilege read-only execution user
CREATE USER DZ_RPT_READER IDENTIFIED BY "<STRONG_REPORT_READER_PASSWORD>"
  DEFAULT TABLESPACE USERS
  TEMPORARY TABLESPACE TEMP;

GRANT CREATE SESSION TO DZ_RPT_READER;

-- 2. Grant SELECT only on approved business reporting views/tables (same set registered as Data Sources)
GRANT SELECT ON RPTAPP.GENMST_CUSTOMER TO DZ_RPT_READER;
GRANT SELECT ON RPTAPP.GEN_PROP_INFORMATION TO DZ_RPT_READER;
```

> **Note:** Granting `DZ_TMP_TEXT`, `DZ_TMP_NUMBER`, and `DZ_TMP_DATE` to `DZ_RPT_READER` happens **after** Step 3 creates those Global Temporary Tables (see Section 4.4). Never grant `SELECT` on any `DZAPP.DZ_*` metadata table or execute grants on `UTL_*` / `DBMS_*` packages to `DZ_RPT_READER`. DataZen automatically opens read-only transactions (`SET TRANSACTION READ ONLY`) and applies query timeouts on `withReportConnection()`.

---

## 3. Step 2 — Configure Production Environment (`.env`)

Copy `.env.example` to `C:\DataZen\config\.env`:

```powershell
Copy-Item .env.example C:\DataZen\config\.env
```

### 3.1 Generate Cryptographic Secrets

`SESSION_SECRET` and `DOWNLOAD_TOKEN_SECRET` **must** each be at least **64 characters**, **high-entropy** (at least 8 distinct characters), **different** from one another, and **must not** contain placeholder text (`replace_with` or `change_me`). Generate two distinct 64-character hex keys in PowerShell using a CSPRNG:

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$b1 = New-Object byte[] 32; $rng.GetBytes($b1); -join ($b1 | ForEach-Object { "{0:x2}" -f $_ })
$b2 = New-Object byte[] 32; $rng.GetBytes($b2); -join ($b2 | ForEach-Object { "{0:x2}" -f $_ })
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
TRUST_PROXY=1
SHUTDOWN_GRACE_MS=20000

# ── Oracle ─────────────────────────────────────────────────────────────────
ORACLE_HOST=oracle-prod.corp.local
ORACLE_PORT=1521
ORACLE_SERVICE=ORCLPDB1
ORACLE_USER=DZAPP
ORACLE_PASSWORD=<STRONG_ORACLE_PASSWORD>
ORACLE_REPORT_USER=DZ_RPT_READER
ORACLE_REPORT_PASSWORD=<STRONG_REPORT_READER_PASSWORD>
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
LDAP_ALLOW_PLAINTEXT=false
LDAP_URL=ldaps://dc01.corp.local:636,ldaps://dc02.corp.local:636
AD_TLS_CA_PATH=C:\DataZen\config\corp-root-ca.pem
LDAP_CONNECT_TIMEOUT_MS=5000
LDAP_OPERATION_TIMEOUT_MS=8000
LDAP_BIND_DN=CN=svc-datazen,OU=Service Accounts,DC=corp,DC=local
LDAP_BIND_PASSWORD=<SVC_ACCOUNT_PASSWORD>
LDAP_USER_SEARCH_BASE=DC=corp,DC=local
LDAP_USER_FILTER=(objectClass=user)(objectCategory=person)
LDAP_REQUIRE_ENTITLEMENT=true
DEV_LOCAL_AUTH=false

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

DataZen validates `.env` at startup and exits immediately if any check fails in `NODE_ENV=production`:
- `ORACLE_POOL_MAX` must be **strictly greater than** `MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE` (e.g., `20 > 10 + 5`).
- `MAX_ROWS_EXPORT >= MAX_ROWS_GRID`, `MAX_PAGE_SIZE <= MAX_ROWS_GRID`, and `SESSION_REFRESH_TTL_SEC <= SESSION_ABSOLUTE_TTL_SEC`.
- `SESSION_SECRET` and `DOWNLOAD_TOKEN_SECRET` must each be at least 64 chars, distinct, high-entropy (at least 8 unique characters), and free of `replace_with` / `change_me`.
- `ORACLE_PASSWORD` must not be `change_me` or `tiger`; `ORACLE_REPORT_USER` and `ORACLE_REPORT_PASSWORD` must be set together (and the password must not be `change_me` or `tiger`).
- `APP_BASE_URL` must use `https://`.
- `CORS_ORIGINS` must explicitly list canonical `https://` origins (no trailing slash, path, or query; no `*`, `null`, or `localhost`/`127.0.0.1`/`[::1]`).
- `TRUST_PROXY` must be a numeric hop count (e.g., `1`) or proxy subnet (e.g., `loopback`) — boolean `true`, `0.0.0.0/0`, `::/0`, and `*` are rejected.
- `DEV_LOCAL_AUTH` must be `false` (it is only allowed in `development`, bound to loopback over HTTP, with LDAP disabled).
- When `LDAP_ENABLED=true`:
  - `LDAP_ALLOW_PLAINTEXT` must be `false`.
  - Every entry in `LDAP_URL` (comma-separated failover URLs supported) must use `ldaps://` and include a hostname.
  - `LDAP_BIND_DN` and `LDAP_BIND_PASSWORD` must be set (`LDAP_BIND_PASSWORD` must not be `change_me`).
  - `LDAP_USER_SEARCH_BASE` must be non-empty and `LDAP_USER_FILTER` must pass static filter validation.
  - `AD_TLS_CA_PATH` must point to an existing readable PEM file on disk.

---

## 4. Step 3 — Deploy Release, Run Migrations & Grant GTTs

DataZen uses `database/migrate.ts` (compiled to `dist/database/migrate.js`), which tracks applied scripts in `DZ_SCHEMA_MIGRATIONS` using SHA-256 checksums and an advisory lock (`SYS.DBMS_LOCK`, falling back to a sentinel row `__LOCK__` if `DBMS_LOCK` is not granted).

### 4.1 Build, Package & Install Production Dependencies

On a build machine (or CI runner) with the source repo:

```powershell
npm ci
npm run build
node scripts/package-release.mjs
```

This creates `release\datazen-v2.zip` containing `dist/` (including `dist/src/server.js`, `dist/database/migrate.js`, `dist/scripts/retention.js`, `dist/scripts/bootstrap-ad-group.js`, and `dist/deploy/healthcheck.js`), `public/`, `database/`, `deploy/`, and `package*.json`.

Extract the archive into `C:\DataZen\app` on the target Windows Server, then install **production-only** dependencies (no `devDependencies` or `tsx` needed in production):

```powershell
cd C:\DataZen\app
npm ci --omit=dev
```

### 4.2 Run Database Migrations

Run the compiled migrator with `--env-file`:

```powershell
cd C:\DataZen\app
node --env-file=C:\DataZen\config\.env dist\database\migrate.js --status
node --env-file=C:\DataZen\config\.env dist\database\migrate.js
```

This applies all **21 migrations (`V0001`–`V0021`)** and idempotent seeds (**`S0001`**, **`S0003`**). *(For local development from source, `npm run migrate:status` and `npm run migrate` are also available.)*

### 4.3 Tables & Database Objects Created (31 Tables Total)

Total tables in `DZAPP`: **31** (`27` base tables + `3` Global Temporary Tables + `DZ_SCHEMA_MIGRATIONS` ledger table), **1** PL/SQL package (`DZ_IMMUTABILITY_CTX`), and **5** compound immutability triggers.

| Migration | Objects Created / Altered | Purpose |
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
| `V0011__create_immutability_triggers.sql` | `DZ_RV_IMMUTABLE_TRG` | Initial trigger preventing modification of published report versions |
| `V0012__create_performance_indexes.sql` | `DZ_RPT_NAME_IX`, `DZ_RV_RPT_STATUS_IX`, `DZ_RPERM_GRANTEE_IX` | Query indexes for report library and permission lookups |
| `V0013__create_audit_and_settings_indexes.sql` | `DZ_AUDIT_OCCURRED_IX`, `DZ_AUDIT_TYPE_IX`, `DZ_AUDIT_ACTOR_IX`, `DZ_AUDIT_TARGET_IX`, `DZ_EXEC_CREATED_STAT_IX` | Query indexes for Audit & Execution logs |
| `V0014__create_dashboards.sql` | `DZ_DASHBOARDS`, `DZ_DASHBOARD_CARDS` | Admin dashboards and pinned KPI/chart cards |
| `V0015__add_report_export_and_viz_settings.sql` | Alters `DZ_REPORT_VERSIONS` | Export format and chart visualization configuration |
| `V0016__phase1_session_and_security.sql` | Adds `DZ_USERS.PERMISSION_EPOCH`, `DZ_CONSUMED_DOWNLOAD_TOKENS`; unique `DZ_SESS_REFRESH_IX`; widens `DZ_LOGIN_ATTEMPTS.SAM_ACCOUNT_NAME` (`256 CHAR`) & `DZ_USER_SESSIONS.USER_AGENT` (`512 CHAR`) | Session invalidation epoch, persistent single-use download token replay prevention, unique refresh hash, CHAR semantics |
| `V0017__phase3_role_separation.sql` | Adds `report.access.all` & `execution.cancel.all`; revokes `admin.surface` from `AUDITOR` | Least-privilege role separation (`REPORT_ADMIN` cannot bypass report ACLs; `AUDITOR` is read-only without admin console access) |
| `V0018__phase4_report_acls.sql` | Adds `DZ_REPORTS.IS_RESTRICTED` (`DEFAULT 'Y'`) with check constraint | Fail-closed per-report ACL enforcement with backward-compatible backfill |
| `V0019__phase6_filter_column_link.sql` | Adds `DZ_REPORT_FILTER_FIELDS.SOURCE_COLUMN_KEY` & `IS_SENSITIVE` | Links filter fields to source columns so restricted/sensitive columns cannot be probed via filters |
| `V0020__phase7_immutability_and_locks.sql` | `DZ_IMMUTABILITY_CTX` package; compound triggers on `DZ_REPORT_VERSIONS`, `DZ_REPORT_COLUMNS`, `DZ_REPORT_FILTER_FIELDS`, `DZ_REPORT_PARAMETERS` | Hardened immutability across published/superseded/archived versions while allowing clean `DRAFT` cascade deletes without `ORA-04091` |
| `V0021__phase9_prod_hardening.sql` | Restricts `DZ_IMMUTABILITY_CTX` via `ACCESSIBLE BY`; adds `DZ_RFO_IMMUTABLE_TRG` & filter-field delete tracking; widens `DZ_AUDIT_EVENTS.IP_ADDRESS` (`64`) & `USER_AGENT` (`512 CHAR`) | Prevents direct package tampering, protects `DZ_REPORT_FILTER_OPERATORS` without `ORA-04091`, supports IPv6 & long user-agent strings |

### 4.4 Grant Session-Private GTT Access to `DZ_RPT_READER`

Now that `V0010` has created the Global Temporary Tables, connect as `SYSDBA` (or `DZAPP` for grants + `SYSDBA` for synonyms) and run:

```sql
GRANT SELECT, INSERT, DELETE ON DZAPP.DZ_TMP_TEXT   TO DZ_RPT_READER;
GRANT SELECT, INSERT, DELETE ON DZAPP.DZ_TMP_NUMBER TO DZ_RPT_READER;
GRANT SELECT, INSERT, DELETE ON DZAPP.DZ_TMP_DATE   TO DZ_RPT_READER;

CREATE OR REPLACE SYNONYM DZ_RPT_READER.DZ_TMP_TEXT   FOR DZAPP.DZ_TMP_TEXT;
CREATE OR REPLACE SYNONYM DZ_RPT_READER.DZ_TMP_NUMBER FOR DZAPP.DZ_TMP_NUMBER;
CREATE OR REPLACE SYNONYM DZ_RPT_READER.DZ_TMP_DATE   FOR DZAPP.DZ_TMP_DATE;
```

### 4.5 Seeded System Roles (`S0001__roles_permissions.sql`) — 17 Permissions, 4 Roles

| Role Code | Permissions Count | Access Summary |
|---|---|---|
| `SYS_ADMIN` | `17` | Full access to all 17 permissions (Users, Roles, AD Groups, Data Sources, Reports, `report.access.all`, `execution.cancel.all`, Settings, Audit, Dashboards) |
| `REPORT_ADMIN` | `11` | `datasource.manage`, `report.create`, `report.edit.any`, `report.publish`, `report.archive`, `report.permission.manage`, `report.run`, `template.manage.own`, `execution.view.all`, `execution.cancel.all`, `admin.surface` *(intentionally excludes `report.access.all`)* |
| `USER` | `2` | Standard user: `report.run`, `template.manage.own` |
| `AUDITOR` | `2` | Read-only auditor: `audit.view`, `execution.view.all` *(intentionally excludes `admin.surface`)* |

Default report categories seeded by `S0003__report_categories.sql`: `GENERAL`, `OPERATIONS`, `FINANCE`, `COMPLIANCE`.

Verify in Oracle as `DZAPP`:

```sql
SELECT OBJECT_NAME, OBJECT_TYPE, STATUS FROM USER_OBJECTS WHERE STATUS <> 'VALID'; -- expect 0 rows
SELECT * FROM USER_ERRORS;                                                          -- expect 0 rows
SELECT COUNT(*) AS TABLE_COUNT FROM USER_TABLES;                                    -- expect 31
SELECT ROLE_CODE, COUNT(rp.PERMISSION_ID) AS PERM_COUNT
FROM DZ_ROLES r
LEFT JOIN DZ_ROLE_PERMISSIONS rp ON rp.ROLE_ID = r.ROLE_ID
GROUP BY ROLE_CODE
ORDER BY ROLE_CODE; -- AUDITOR=2, REPORT_ADMIN=11, SYS_ADMIN=17, USER=2
```

---

## 5. Step 4 — Connect Active Directory (LDAPS) & Map Users

### 5.1 Prepare Active Directory Objects

1. **Create a Bind Service Account** in AD (e.g., `CN=svc-datazen,OU=Service Accounts,DC=corp,DC=local`):
   - Standard domain user (no Domain Admin privileges required).
   - Configure password rotation (or gMSA) and disable interactive logon.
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

Before the first admin logs in, seed the `SYS_ADMIN` AD group mapping into `DZ_AD_GROUP_ROLE_MAPPINGS` using the compiled script:

```powershell
cd C:\DataZen\app
$env:AD_GROUP_SID = "S-1-5-21-XXXXXXXXXX-XXXXXXXXXX-XXXXXXXXXX-XXXX"
$env:AD_GROUP_NAME = "DataZen-SysAdmins"
$env:AD_GROUP_DN = "CN=DataZen-SysAdmins,OU=Groups,DC=corp,DC=local"
node --env-file=C:\DataZen\config\.env dist\scripts\bootstrap-ad-group.js
```

### 5.5 Map Remaining Groups in the Admin UI

1. Sign in at `https://datazen.corp.local/login` with an AD user who is a member of `DataZen-SysAdmins`.
2. Navigate to **Administration → Users & Roles → AD Groups** (`/admin/directory`).
3. Map `DataZen-Users` → `USER`, `DataZen-ReportAdmins` → `REPORT_ADMIN`, and `DataZen-Auditors` → `AUDITOR` using their group SIDs.
4. *(Optional)* Per-report access is fail-closed (`IS_RESTRICTED = 'Y'`); assign report grants in **Administration → Manage Reports** (`DZ_REPORT_PERMISSIONS`).

---

## 6. Step 5 — Harden & Run in Production

### 6.1 Windows Service Account & Directory Hardening

Create a dedicated low-privilege Windows/AD service account (e.g., `CORP\svc_datazen`) with `SeDenyInteractiveLogonRight` and restrict file permissions (see also [deploy/windows-hardening-and-tls.md](deploy/windows-hardening-and-tls.md)):

```powershell
icacls "C:\DataZen\config\.env" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)"
icacls "C:\DataZen\config\corp-root-ca.pem" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)"
icacls "C:\DataZen\logs" /grant "CORP\svc_datazen:(OI)(CI)(M)"
```

> Do **not** disable Windows Defender real-time scanning or add blanket exclusions for application directories.

### 6.2 Configure Nginx Reverse Proxy (HTTPS Termination)

Use [deploy/nginx-intranet.conf](deploy/nginx-intranet.conf) so Nginx listens on `443` and proxies to `http://127.0.0.1:3000`:
- Keep `proxy_buffering off;` and `proxy_request_buffering off;` so large XLSX streaming exports and SSE progress do not stall.
- Keep `proxy_read_timeout 900s;` scoped to streaming exports/APIs to match `EXPORT_TIMEOUT_SEC=900`.
- Keep `TRUST_PROXY=1` (or `loopback`) in `.env` so Express resolves `X-Forwarded-For` from Nginx accurately without accepting spoofed client headers.

### 6.3 Start & Persist with PM2 (or NSSM)

Verify paths in [deploy/ecosystem.config.cjs](deploy/ecosystem.config.cjs) (`cwd: "C:\\DataZen\\app"`, `node_args: "--max-old-space-size=1536 --max-http-header-size=131072 --env-file=C:\\DataZen\\config\\.env"`, `UV_THREADPOOL_SIZE: "32"`), then start:

```powershell
pm2 start C:\DataZen\app\deploy\ecosystem.config.cjs
pm2 save
```

> **Note:** Start Node with `--max-http-header-size=131072` (already configured in `package.json` and [deploy/ecosystem.config.cjs](deploy/ecosystem.config.cjs)). If using NSSM instead of PM2, see Section 8 of [deployment_steps.txt](deployment_steps.txt).

### 6.4 Configure Scheduled Maintenance Tasks

Both maintenance scripts are pre-compiled in `dist/` (no `tsx` or `devDependencies` required). Register them in Windows Task Scheduler:

```powershell
# Healthcheck every 5 minutes (checks http://127.0.0.1:3000/api/ready)
schtasks /Create /TN "DataZen-Healthcheck" `
  /TR "\"C:\Program Files\nodejs\node.exe\" C:\DataZen\app\dist\deploy\healthcheck.js" `
  /SC MINUTE /MO 5 /RU "CORP\svc_datazen" /RP "<SVC_PASSWORD>" /F

# Nightly DB retention cleanup at 02:00 (executions excl. RUNNING, audit events,
# login attempts, expired sessions & consumed download tokens)
schtasks /Create /TN "DataZen-Retention" `
  /TR "\"C:\Program Files\nodejs\node.exe\" --env-file=C:\DataZen\config\.env C:\DataZen\app\dist\scripts\retention.js" `
  /SC DAILY /ST 02:00 /RU "CORP\svc_datazen" /RP "<SVC_PASSWORD>" /F
```

In addition, DataZen runs an hourly background cleanup for Excel execution audit artifacts under `C:\DataZen\logs\audit-artifacts\` using `AUDIT_ARTIFACT_RETENTION_DAYS` (default `30` days; `0` disables auto-delete). Admins can update that setting or manually purge files by date range under **Administration → Audit & Ops → Audit** (`/admin/audit`).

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
| Startup fails: `AD_TLS_CA_PATH must point to an existing readable CA certificate file in production` | Missing or unreadable PEM path when `NODE_ENV=production` and `LDAP_ENABLED=true` | Verify `AD_TLS_CA_PATH` points to the readable PEM file and grant `(R)` to `CORP\svc_datazen` |
| Startup fails: `TRUST_PROXY must be a hop count ... instead of boolean 'true'` | `TRUST_PROXY=true` or wildcard subnet used in production | Set `TRUST_PROXY=1` (single Nginx hop) or `loopback` |
| Startup fails: `CORS_ORIGINS entries must use https://` or `must not include localhost/loopback` | Insecure or loopback origin configured in production | Set `CORS_ORIGINS` to canonical `https://datazen.corp.local` (no trailing slash) |
| Startup fails: `ORACLE_POOL_MAX must be greater than MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE` | Pool max too small for execution concurrency + metadata reserve | Increase `ORACLE_POOL_MAX` (e.g., `20` when concurrency is `10` and reserve is `5`) |
| `Warning: EXECUTE privilege on DBMS_LOCK is absent; falling back to sentinel row lock.` | `DZAPP` lacks `EXECUTE ON SYS.DBMS_LOCK` during `migrate.js` | Harmless warning; run `GRANT EXECUTE ON SYS.DBMS_LOCK TO DZAPP;` as `SYSDBA` to eliminate it |
| Login returns `AUTH_NOT_ENTITLED` | User authenticated in AD, but none of their `tokenGroups` SIDs are mapped in `DZ_AD_GROUP_ROLE_MAPPINGS` | Map their AD group SID in `/admin/directory` or run `node --env-file=C:\DataZen\config\.env dist\scripts\bootstrap-ad-group.js` |
| Login returns `AUTH_DIRECTORY_AMBIGUOUS` | Multiple AD objects matched `sAMAccountName` or `userPrincipalName` | Narrow `LDAP_USER_SEARCH_BASE` or fix duplicate AD attributes |
| `ORA-00942: table or view does not exist` on Data Source introspection or report run | `DZAPP` or `DZ_RPT_READER` lacks `SELECT` privilege on the target schema's table/view | Run `GRANT SELECT ON <SCHEMA>.<OBJECT> TO DZAPP;` and `TO DZ_RPT_READER;` |
| `ORA-04091` or `ORA-20001`/`-20002`/`-20003` on version edits | Editing a published/superseded/archived version or missing `V0020`/`V0021` triggers | Create a new `DRAFT` version instead of editing published ones; confirm `V0021` is applied and `USER_OBJECTS` has 0 `INVALID` objects |
