# DataZen — Office Intranet & VPN Deployment Guide

This guide covers deploying **DataZen** on an office intranet so both on-premises LAN users and remote VPN users can access it securely and reliably under concurrent load.

---

## 1. Recommended Architecture

```text
[Office LAN / VPN Users]
         │  HTTPS (port 443)
         ▼
[Nginx or IIS Reverse Proxy]
   ├── Static React UI (apps/web/dist)  ──► served directly by Nginx/IIS
   └── /api/* + /health + /ready        ──► proxied to 127.0.0.1:8080 (Node API via PM2)
                                                     │
                                                     ▼
                                            [Oracle Database]
```

> **Why HTTPS is mandatory in production:**
> In `apps/api/src/routes/auth.ts`, when `NODE_ENV=production`, `accessToken` and `refreshToken` cookies are set with `secure: true`. Browsers **refuse to store or send `Secure` cookies over plain `http://`** for non-localhost hostnames or IP addresses. Terminate TLS at Nginx or IIS using your internal CA certificate (or an organization-trusted self-signed certificate).

---

## 2. Step-by-Step Deployment

### Step 1: Build the Production Bundle

On the deployment host (Windows Server or Linux):

```powershell
npm ci
npm run build
```

This compiles `packages/shared`, `apps/api/dist`, and `apps/web/dist`.

### Step 2: Run Database Migrations & Bootstrap Admin

Ensure Oracle is reachable and run migrations:

```powershell
npm run migrate
```

To bootstrap the initial admin user (requires `ADMIN_PASSWORD`, `ORACLE_USER`, and `ORACLE_PASSWORD` in `.env` or environment):

```powershell
npm run bootstrap:admin
```

### Step 3: Configure Production `.env`

Create/update `.env` at the repository root (validated by `apps/api/src/config/env.ts`):

```env
NODE_ENV=production
APP_NAME=DataZen
APP_TIMEZONE=Asia/Kolkata
LOG_LEVEL=info
LOG_DIR=./logs
LOG_SQL=false

# Bind API to localhost behind the reverse proxy
HOST=127.0.0.1
PORT=8080

# Internal DNS hostname (recommended) or server LAN IP
FRONTEND_URL=https://datazen.office.local
CORS_ORIGINS=https://datazen.office.local

# Required behind Nginx / IIS so req.ip and rate limits see real client IPs
TRUST_PROXY=true

# Set false when Nginx/IIS serves apps/web/dist directly (recommended for load);
# set true if you want Node.js to serve the built frontend itself.
SERVE_STATIC=false
STATIC_DIR=../web/dist

# Oracle connection & pool
ORACLE_HOST=localhost
ORACLE_PORT=1521
ORACLE_SERVICE=XEPDB1
ORACLE_USER=RPTAPP
ORACLE_PASSWORD=<strong-db-password>
ORACLE_POOL_MIN=4
ORACLE_POOL_MAX=30
ORACLE_POOL_INCREMENT=2
ORACLE_METADATA_RESERVE=5

# Strong unique 64+ character secrets (must NOT contain the word "development")
JWT_SECRET=<64+ random chars>
JWT_REFRESH_SECRET=<64+ random chars>
DOWNLOAD_TOKEN_SECRET=<64+ random chars>

# Load & concurrency controls
MAX_CONCURRENT_EXECUTIONS=15
MAX_CONCURRENT_EXECUTIONS_PER_USER=2
MAX_CONCURRENT_EXPORTS=3
MAX_ROWS_EXPORT=500000
EXPORT_TIMEOUT_SEC=900
RATE_LIMIT_GLOBAL_PER_MIN=2000
```

### Step 4: Run the API with PM2

Use `ecosystem.config.cjs` at the repo root:

```powershell
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
```

On Windows Server, configure PM2 (or NSSM / Windows Task Scheduler) to start automatically on system boot.

> **Keep `instances: 1` in `ecosystem.config.cjs`:**
> DataZen maintains several in-process stateful structures:
> - Execution concurrency semaphores (`apps/api/src/services/semaphore.ts`)
> - `inFlight` query cancellation map (`apps/api/src/services/executionService.ts`)
> - SSE connected client registry (`apps/api/src/services/sseService.ts`)
> - Rate limiters (`apps/api/src/utils/rateLimit.ts`)
> - Consumed download-token JTIs (`apps/api/src/services/downloadToken.ts`)
>
> A single Node.js process handles high HTTP concurrency via async I/O without splitting this state across workers.

### Step 5: Configure the Reverse Proxy

#### Option A: Nginx (Recommended)

```nginx
server {
    listen 80;
    server_name datazen.office.local;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name datazen.office.local;

    ssl_certificate     /path/to/intranet.crt;
    ssl_certificate_key /path/to/intranet.key;

    # Serve built frontend directly (offloads static traffic from Node.js)
    root D:/DataZen/apps/web/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # SSE endpoint: disable buffering so live events stream immediately
    location /api/events {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }

    # API, Health & Readiness endpoints
    location ~ ^/(api|health|ready) {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 900s; # Matches EXPORT_TIMEOUT_SEC
        client_max_body_size 10m;
    }
}
```

#### Option B: IIS (Windows Server)

1. Install **URL Rewrite** and **Application Request Routing (ARR)** in IIS.
2. Enable **Proxy** in ARR Server Proxy Settings.
3. Point the IIS site physical path to `D:\DataZen\apps\web\dist` and add URL Rewrite rules:
   - Proxy `/api/*`, `/health`, and `/ready` to `http://127.0.0.1:8080/{R:0}`.
   - Rewrite all other non-file/non-directory routes to `/index.html` (SPA fallback).
   - Disable response buffering for `/api/events` so SSE works in real time.

### Step 6: Network, Firewall & VPN Access

1. **Host Firewall**:
   - Allow inbound TCP `443` (and `80` for HTTPS redirect) from your office LAN and VPN subnets.
   - Keep `8080` (Node API) and `1521` (Oracle) blocked from external access.
2. **Internal DNS & VPN**:
   - Create an internal DNS `A` record (e.g., `datazen.office.local` → server LAN IP).
   - Ensure your VPN profile pushes the internal DNS server (and split-tunnel route to the server subnet, if applicable) to remote VPN clients.

---

## 3. Load & Concurrency Tuning

DataZen includes built-in protection in `apps/api/src/config/env.ts` so concurrent users do not overwhelm Node.js or Oracle:

| Setting | Default | Production / Load Recommendation |
|---|---|---|
| `ORACLE_POOL_MIN` / `ORACLE_POOL_MAX` | `2` / `20` | Set `4` / `30–50` depending on Oracle capacity. Always keep `ORACLE_POOL_MAX > ORACLE_METADATA_RESERVE`. |
| `ORACLE_METADATA_RESERVE` | `5` | Reserves pool connections for auth, metadata, and health checks so heavy queries never block logins. |
| `MAX_CONCURRENT_EXECUTIONS` | `10` | Caps simultaneous report queries (`<= ORACLE_POOL_MAX - ORACLE_METADATA_RESERVE`). |
| `MAX_CONCURRENT_EXECUTIONS_PER_USER` | `2` | Prevents one user from opening many tabs and starving other users. |
| `MAX_CONCURRENT_EXPORTS` | `3` | **Keep low (`2–4`)** — ExcelJS builds workbooks in memory up to `MAX_ROWS_EXPORT`, so capping concurrent exports prevents out-of-memory spikes. |
| `RATE_LIMIT_GLOBAL_PER_MIN` | `600` | **Important for VPN users:** If all VPN users share one NAT/gateway IP, `600/min` per IP can be hit quickly. Raise to `2000–5000` if VPN traffic shares a single IP. |
| `max_memory_restart` (`ecosystem.config.cjs`) | `1G` | Increase to `2G`–`4G` if large Excel exports (`MAX_ROWS_EXPORT=500000`) are run frequently. |

---

## 4. Verification Checklist After Deployment

1. Visit `https://datazen.office.local/health` and `/ready` — verify Oracle pool status is healthy.
2. Test login from both an **office LAN machine** and a **VPN-connected machine**.
3. Verify cookies (`accessToken`, `refreshToken`) are stored in DevTools (confirming HTTPS + `CORS_ORIGINS` + `TRUST_PROXY` are working).
4. Run a report and trigger an Excel export to verify query execution, SSE notifications, and file download.
