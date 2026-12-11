@echo off
chcp 65001 >nul
title PRO SCRIM YUMEO
cd /d "%~dp0"

:: ========== CAU HINH ==========
set PORT=3000

:: Neu dung Supabase, bo comment 2 dong duoi va dien gia tri that:
:: set SUPABASE_URL=https://xxxxx.supabase.co
:: set SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

:: ==============================

echo.
echo  PRO SCRIM YUMEO - Node.js
echo  ========================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [LOI] Chua cai Node.js. Tai tai: https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\@supabase\supabase-js" (
  echo Dang cai dependency...
  call npm install
  if errorlevel 1 (
    echo [LOI] npm install that bai.
    pause
    exit /b 1
  )
)

:loop
node server.js
echo.
echo May chu da tat. Tu khoi dong lai sau 3 giay...
timeout /t 3 /nobreak >nul
goto loop
