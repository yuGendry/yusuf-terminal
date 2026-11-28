@echo off
title JARVIS
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is not installed. Opening the download page...
  echo Install the LTS version, then run this file again.
  start https://nodejs.org/
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing JARVIS. This takes a minute or two...
  call npm install
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
)
call node scripts\ensure-electron.js
if errorlevel 1 ( pause & exit /b 1 )
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
