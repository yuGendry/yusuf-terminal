@echo off
title Build JARVIS installer
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 ( echo Install Node.js from https://nodejs.org first. & start https://nodejs.org/ & pause & exit /b 1 )
echo Installing dependencies...
call npm install
if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )
echo Building the Windows installer...
call npm run dist
if errorlevel 1 ( echo Build failed. & pause & exit /b 1 )
echo.
echo Done! Run the "JARVIS Setup" file in the dist folder to install JARVIS like a normal app.
start "" "%~dp0dist"
pause
