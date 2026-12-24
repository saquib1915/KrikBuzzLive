@echo off
cd /d "%~dp0"
if exist "%~dp0runtime\node.exe" (
  set "KRIBBUZZ_NODE=%~dp0runtime\node.exe"
  goto run_app
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.13 or later is required. Install a current Node.js LTS release from https://nodejs.org/
  pause
  exit /b 1
)
set "KRIBBUZZ_NODE=node"
:run_app
"%KRIBBUZZ_NODE%" -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo This Node.js version does not include the required SQLite module.
  echo Install Node.js 22.13 or later from https://nodejs.org/
  pause
  exit /b 1
)
echo Starting Krikbuzz Live. Keep this window open while using the app.
"%KRIBBUZZ_NODE%" launch.js
if errorlevel 1 (
  echo Krikbuzz Live could not start. See the message above.
  pause
  exit /b 1
)
