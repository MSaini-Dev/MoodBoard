@echo off
setlocal
title Moodboard Backend
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 or newer, then run start.bat again.
  pause
  exit /b 1
)
echo Starting Moodboard frontend and backend...
node "%~dp0start.mjs" %*
set "MOODBOARD_EXIT=%ERRORLEVEL%"
if not "%MOODBOARD_EXIT%"=="0" pause
exit /b %MOODBOARD_EXIT%
