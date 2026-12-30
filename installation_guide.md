# DataZen v2 Installation Guide (Local Development)

This guide covers quick local setup for **DataZen v2** on a new workstation.

> For production deployment, Active Directory (LDAPS), TLS termination, hardening, and consolidated Oracle SQL DDL, see [setup_guide.md](setup_guide.md) and [deployment_steps.txt](deployment_steps.txt).

## 1. Prerequisites
- **Node.js**: **26.x LTS** (`>=26.0.0`, e.g., `v26.15.1`)
- **npm**: Comes with Node.js (`npm 11.x`)
- **Oracle Database**: Oracle Database 19c / 21c / XE (e.g., `XEPDB1` or `ORCLPDB1`)
- **Git**: For cloning the repository

## 2. Create Oracle Database Users
Connect to your target PDB as `SYSDBA` (using SQL*Plus, SQLcl, or SQL Developer):

```sql
sqlplus sys/<sys_password>@<oracle_host>:1521/<pdb_service> as sysdba
```

Create the dedicated application metadata schema (`DZAPP`):

```sql
CREATE USER DZAPP IDENTIFIED BY "<STRONG_ORACLE_PASSWORD>"
  DEFAULT TABLESPACE USERS
  TEMPORARY TABLESPACE TEMP
  QUOTA UNLIMITED ON USERS;

GRANT CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE,
      CREATE TRIGGER, CREATE PROCEDURE, CREATE SYNONYM TO DZAPP;
GRANT EXECUTE ON SYS.DBMS_LOCK TO DZAPP; -- Recommended for migrate.js advisory lock
```

Grant `SELECT` only on the specific business views/tables you want DataZen to expose (never grant `SELECT ANY TABLE` or DML on business schemas). For production, also create a separate least-privilege `DZ_RPT_READER` user as documented in [setup_guide.md](setup_guide.md#23-create-the-sandboxed-report-reader-dz_rpt_reader--recommended).

## 3. Configure `.env`
Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Generate two **distinct** 64-character hex secrets for `SESSION_SECRET` and `DOWNLOAD_TOKEN_SECRET`:

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$b1 = New-Object byte[] 32; $rng.GetBytes($b1); -join ($b1 | ForEach-Object { "{0:x2}" -f $_ })
$b2 = New-Object byte[] 32; $rng.GetBytes($b2); -join ($b2 | ForEach-Object { "{0:x2}" -f $_ })
```

Update `.env` with your Oracle connection details (`ORACLE_HOST`, `ORACLE_PORT`, `ORACLE_SERVICE`, `ORACLE_USER=DZAPP`, `ORACLE_PASSWORD`) and generated secrets.

For local loopback-only development without AD, set `DEV_LOCAL_AUTH=true` (with `NODE_ENV=development`, `HOST=127.0.0.1`, `LDAP_ENABLED=false`, and HTTP `APP_BASE_URL`), copy `config/dev-users.example.json` to `config/dev-users.json`, and replace `<generate with: ...>` with your own `crypto.scryptSync` hash. Never commit `.env` or `config/dev-users.json`.

## 4. Install Dependencies & Run Migrations
```powershell
npm ci
npm run migrate:status
npm run migrate
```

This applies `V0001`–`V0021` and idempotent seeds (`S0001`, `S0003`). If you configured `DZ_RPT_READER`, grant `SELECT, INSERT, DELETE` and synonyms on `DZAPP.DZ_TMP_TEXT`, `DZAPP.DZ_TMP_NUMBER`, and `DZAPP.DZ_TMP_DATE` after migrating.

For production AD authentication, build first (`npm run build`) and bootstrap your initial `SYS_ADMIN` AD group mapping instead of local dev auth:

```powershell
npm run build
$env:AD_GROUP_SID = "S-1-5-21-XXXXXXXXXX-XXXXXXXXXX-XXXXXXXXXX-XXXX"
$env:AD_GROUP_NAME = "DataZen-SysAdmins"
node --env-file=.env dist\scripts\bootstrap-ad-group.js
```

## 5. Run the Application
- **Development mode** (auto-reloads server & Tailwind CSS):
  ```powershell
  npm run dev
  ```
- **Production-like local build:**
  ```powershell
  npm run build
  node --max-http-header-size=131072 --env-file=.env dist\src\server.js
  ```

Open [http://127.0.0.1:3000/login](http://127.0.0.1:3000/login). Health endpoints are available at `/api/health` and `/api/ready`.
