@echo off
setlocal EnableExtensions
title Classroom AI - setup and run
cd /d "%~dp0"

rem ================================================================
rem  Classroom AI - one-click setup and run
rem
rem  Double-click: installs dependencies (npm + uv), creates local
rem  demo config on first run, then starts backend + frontend and
rem  opens http://localhost:3000
rem
rem  Usage:
rem    setup-and-run.bat           install + run (normal double-click)
rem    setup-and-run.bat /install  install only, do not start anything
rem ================================================================

echo.
echo  ============================================================
echo    Classroom AI - setup and run
echo  ============================================================
echo.

rem ---------------- prerequisites --------------------------------
where node >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] Node.js was not found.
    echo          Install Node 22+ from https://nodejs.org then run this again.
    echo.
    pause
    exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] npm was not found. Reinstall Node.js from https://nodejs.org
    echo.
    pause
    exit /b 1
)
where uv >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] uv ^(Python package manager^) was not found.
    echo          Install it with:
    echo              winget install --id astral-sh.uv -e
    echo          then close and reopen this window and try again.
    echo.
    pause
    exit /b 1
)

echo  [1/4] Installing Node dependencies...
call npm install
if errorlevel 1 (
    echo  [ERROR] npm install failed. See output above.
    pause
    exit /b 1
)
echo        done.

echo  [2/4] Installing Python dependencies ^(uv workspace^)...
uv sync --all-packages
if errorlevel 1 (
    echo  [ERROR] uv sync failed. See output above.
    pause
    exit /b 1
)
echo        done.

rem ---------------- first-run configuration -----------------------
rem .env is created ONCE from the template with local demo mode on
rem (DEV_AUTH_BYPASS=1) so the classroom runs with no accounts or
rem keys. Edit .env later to add GEMINI_API_KEY and turn the bypass
rem off for anything non-local. This script never overwrites an
rem existing .env.
if not exist ".env" (
    echo  [3/4] Creating .env from .env.example ^(local demo mode^)...
    powershell -NoProfile -Command ^
        "(Get-Content '.env.example' -Raw) -replace 'DEV_AUTH_BYPASS=0','DEV_AUTH_BYPASS=1' | Set-Content '.env' -NoNewline"
    if exist ".env" ( echo        done. ) else ( echo        [WARN] could not create .env - continuing with built-in defaults. )
) else (
    echo  [3/4] .env already exists - left untouched.
)

rem Frontend needs to know the API URL and demo-auth mode. Created
rem once, never overwritten (gitignored either way).
if not exist "apps\web\.env.local" (
    (
        echo NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
        echo NEXT_PUBLIC_DEV_AUTH_BYPASS=1
    ) > "apps\web\.env.local"
    echo        apps\web\.env.local created.
)

rem ---------------- launch ---------------------------------------
if /i "%~1"=="/install" (
    echo.
    echo  [4/4] Skipped - install-only mode, dependencies are ready.
    echo.
    pause
    exit /b 0
)

echo  [4/4] Starting servers...
start "Classroom AI - backend (port 8000)" cmd /k "uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload"
start "Classroom AI - frontend (port 3000)" cmd /k "npm run dev"

rem give the servers a moment, then open the classroom
timeout /t 8 /nobreak >nul
start "" "http://localhost:3000"

echo.
echo  ============================================================
echo    Two server windows are now open:
echo      - backend  ^<-- http://127.0.0.1:8000  ^(close to stop^)
echo      - frontend ^<-- http://localhost:3000   ^(close to stop^)
echo.
echo    Without GEMINI_API_KEY the teacher reports honestly that
echo    she has no AI key instead of pretending. To enable real
echo    lessons, edit .env and set GEMINI_API_KEY.
echo.
echo    First run can take ~30s while Next.js compiles.
echo  ============================================================
echo.
pause
endlocal
