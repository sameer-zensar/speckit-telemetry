@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 18 or newer is required: https://nodejs.org & pause & exit /b 1)
echo Spec Kit Telemetry - dashboard at http://localhost:4318/  (close this window to stop)
start "" http://localhost:4318/
node server.js
pause
