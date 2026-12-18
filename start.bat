@echo off
REM Sule Khaata - start the app on this Windows laptop.
REM Double-click this file. Keep the black window open while the app is in use.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing... this needs internet once.
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
if not exist client\dist\index.html (
  echo Building the app...
  call npm run build || (pause & exit /b 1)
)
echo.
echo Open the address shown below on this laptop, or on the phone (same Wi-Fi).
call npm start
pause
