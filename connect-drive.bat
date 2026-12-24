@echo off
setlocal
cd /d "%~dp0"
if not exist "backend\data" mkdir "backend\data"
if not exist "backend\data\google-client.json" (
  echo Copy the Google Desktop OAuth client JSON to backend\data\google-client.json.
  echo Read DRIVE-SETUP.md for the steps. Do not send credentials in chat.
  pause
  exit /b 1
)
if not exist "backend\node_modules\google-auth-library\package.json" (
  call npm.cmd --prefix backend ci
  if errorlevel 1 exit /b 1
)
node backend\connect-drive.mjs
pause
