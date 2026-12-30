@echo off
setlocal
cd /d "%~dp0"
title DataZen v2

echo ==========================================
echo   DataZen v2 - Local Launcher
echo ==========================================

if not exist ".env" (
  echo [1/4] Creating .env from .env.example with freshly generated secrets...
  copy /Y ".env.example" ".env" >nul
  node -e "const fs=require('fs'),c=require('crypto'); let s=fs.readFileSync('.env','utf8'); s=s.replace(/^SESSION_SECRET=.*$/m,'SESSION_SECRET='+c.randomBytes(32).toString('hex')).replace(/^DOWNLOAD_TOKEN_SECRET=.*$/m,'DOWNLOAD_TOKEN_SECRET='+c.randomBytes(32).toString('hex')); fs.writeFileSync('.env',s);"
  if errorlevel 1 goto :error
  echo [NOTE] Review .env to set ORACLE_PASSWORD before first start.
)

if not exist "node_modules" (
  echo [2/4] Installing dependencies...
  call npm install
  if errorlevel 1 goto :error
)

if not exist "dist\src\server.js" (
  echo [3/4] Building DataZen v2...
  call npm run build
  if errorlevel 1 goto :error
) else if not exist "public\css\app.css" (
  echo [3/4] Building DataZen v2...
  call npm run build
  if errorlevel 1 goto :error
) else (
  echo [3/4] Build artifacts found.
)

echo [4/4] Running database migrations (if Oracle is reachable)...
call npm run migrate
if errorlevel 1 (
  echo [ERROR] Database migration failed - check Oracle connection in .env before starting.
  goto :error
)

echo.
echo Starting DataZen v2 at http://localhost:3000/login ...
echo Press Ctrl+C in this window to stop the server.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000/login"
node --max-http-header-size=131072 --env-file=.env dist\src\server.js
if errorlevel 1 goto :error
goto :end

:error
echo.
echo [ERROR] DataZen v2 exited with an error.
pause

:end
endlocal
