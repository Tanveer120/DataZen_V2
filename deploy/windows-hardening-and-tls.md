# DataZen v2 Windows Server Hardening & TLS Setup

## 1. Dedicated Low-Privilege Service Account & Directory ACLs
Create a dedicated service account (e.g. `CORP\svc_datazen`) with no interactive logon (`SeDenyInteractiveLogonRight`) and grant read-only access to `C:\DataZen\config\` and write access only to `C:\DataZen\logs\`:

```powershell
icacls "C:\DataZen\config\.env" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)" "NT AUTHORITY\SYSTEM:(F)"
icacls "C:\DataZen\certs\ad-ca.pem" /inheritance:r /grant "CORP\svc_datazen:(R)" "BUILTIN\Administrators:(F)" "NT AUTHORITY\SYSTEM:(F)"
icacls "C:\nginx\certs\datazen.corp.local.key" /inheritance:r /grant "BUILTIN\Administrators:(F)" "NT AUTHORITY\SYSTEM:(F)"
icacls "C:\DataZen\logs" /grant "CORP\svc_datazen:(OI)(CI)(M)"
```

## 2. PM2 / NSSM Reboot Auto-Start
```powershell
pm2 start C:\DataZen\app\deploy\ecosystem.config.cjs --env production
pm2 save
# Note: on Windows, use NSSM or pm2-windows-service and verify across a real server reboot before cutover
```

## 3. Windows Task Scheduler Jobs
```powershell
# Healthcheck every 5 minutes
schtasks /Create /TN "DataZen-Healthcheck" /TR "node C:\DataZen\app\dist\deploy\healthcheck.js" /SC MINUTE /MO 5 /RU "CORP\svc_datazen" /F

# Nightly retention cleanup at 02:00
schtasks /Create /TN "DataZen-Retention" /TR "node --env-file=C:\DataZen\config\.env C:\DataZen\app\dist\scripts\retention.js" /SC DAILY /ST 02:00 /RU "CORP\svc_datazen" /F
```

## 4. TLS, Internal DNS & VPN Split-Tunnel Checklist
- Terminate HTTPS on Nginx (`deploy/nginx-intranet.conf`, `proxy_buffering off;`) or IIS ARR with response buffering disabled.
- Verify `datazen.corp.local` resolves over both office LAN DNS and corporate VPN split-tunnel DNS.
