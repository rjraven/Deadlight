@echo off
title Deadlight
cd /d "%~dp0"
rem New sound packs dropped in art_src are unpacked into the game once, then the zip goes to _TRASH.
if exist "art_src\sfx_skill.zip" (
  powershell -NoProfile -Command "Expand-Archive -Force 'art_src\sfx_skill.zip' 'public\assets\sfx'; Expand-Archive -Force 'art_src\sfx_skill.zip' 'dist\assets\sfx'"
  if not exist _TRASH mkdir _TRASH
  move /y "art_src\sfx_skill.zip" "_TRASH\sfx_skill_%RANDOM%.zip" >nul
)
if exist "art_src\icons_pack.zip" (
  powershell -NoProfile -Command "Expand-Archive -Force 'art_src\icons_pack.zip' 'public\assets\icons'; Expand-Archive -Force 'art_src\icons_pack.zip' 'dist\assets\icons'"
  if not exist _TRASH mkdir _TRASH
  move /y "art_src\icons_pack.zip" "_TRASH\icons_pack_%RANDOM%.zip" >nul
)
if not exist dist\index.html (
  echo dist\index.html missing. Run BUILD.bat first.
  pause & exit /b 1
)
if exist node_modules\electron\dist\electron.exe goto run
where npm >nul 2>nul
if %errorlevel%==0 (
  echo First run: installing the desktop shell. This takes a minute...
  call npm install --no-audit --no-fund
  if exist node_modules\electron\dist\electron.exe goto run
)
where python >nul 2>nul
if %errorlevel%==0 (
  echo Node.js not found - opening in your browser instead.
  start "" http://localhost:8123/index.html
  python -m http.server 8123 -d dist
  exit /b 0
)
echo Install Node.js LTS from https://nodejs.org then run PLAY.bat again.
pause & exit /b 1
:run
rem Windows graphics setting for this app = High performance (dedicated GPU). Per-user, only affects this exe.
reg add "HKCU\Software\Microsoft\DirectX\UserGpuPreferences" /v "%~dp0node_modules\electron\dist\electron.exe" /t REG_SZ /d "GpuPreference=2;" /f >nul 2>nul
start "" node_modules\electron\dist\electron.exe .
