@echo off
rem Starts the hub that sends the game from the iPhone to the XREAL glasses, and shows how to connect them.
title Chess Alive - Occhiali XREAL
cd /d "%~dp0hub"
where node >nul 2>nul
if errorlevel 1 (
  echo Serve Node.js 24 o successivo: https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules call npm install --no-fund --no-audit
if not exist ..\web\node_modules call npm --prefix ..\web install --no-fund --no-audit
call npm run start:full -- --open
if errorlevel 1 pause
