@echo off
title Move old files to _TRASH
cd /d "%~dp0"
set "VER=knight"
if exist VERSION.txt set /p VER=<VERSION.txt
echo.
echo  1 = Trash outdated files (rejected paintings, backups, temp files, everything in trash_list.txt)
echo  2 = Move the WHOLE current version (%VER%) into _TRASH so a new version can replace it
echo  Nothing is ever deleted - it all goes to _TRASH.
echo.
choice /C 12Q /M "Pick 1, 2 or Q to quit"
if errorlevel 3 exit /b 0
if errorlevel 2 goto whole
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\cleanup.ps1"
pause
exit /b 0
:whole
choice /M "Really move %VER% to _TRASH now"
if errorlevel 2 exit /b 0
powershell -NoProfile -ExecutionPolicy Bypass -Command "$root=(Get-Location).Path; $s=Get-Date -Format 'yyyy-MM-dd_HHmm'; $d=Join-Path $root ('_TRASH\' + $s + '_' + $env:VER); New-Item -ItemType Directory -Force $d | Out-Null; $keep=@('_TRASH','node_modules','MOVE.bat','.git'); Get-ChildItem -Force $root | Where-Object { $keep -notcontains $_.Name } | ForEach-Object { Move-Item -LiteralPath $_.FullName -Destination $d -Force; Write-Host ('  moved ' + $_.Name) }; Write-Host ''; Write-Host ('Archived to _TRASH\' + $s + '_' + $env:VER)"
pause
