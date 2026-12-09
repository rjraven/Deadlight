@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --no-audit --no-fund
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\sfx_manifest.ps1"
call npx vite build
echo Done. Run PLAY.bat
pause
