@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --no-audit --no-fund
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\sfx_manifest.ps1"
echo Dev server with live reload: http://localhost:5173
start "" http://localhost:5173
call npx vite
