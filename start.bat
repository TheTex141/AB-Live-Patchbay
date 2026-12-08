@echo off
title AB LIVE - Patchbay
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
start "" http://localhost:8090/
node server.js
pause
