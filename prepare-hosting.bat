@echo off
setlocal
cd /d "%~dp0"
echo ===============================================
echo   PLANNER - BUILD HOSTING PACKAGE (PHP HOST)
echo ===============================================
echo.
where npm >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js/npm is not installed or is not in PATH.
  echo Install Node.js, reopen this window, and run this file again.
  pause
  exit /b 1
)
echo [1/2] Building the production version...
call npm run build
if errorlevel 1 (
  echo.
  echo BUILD FAILED. Do not upload anything yet.
  pause
  exit /b 1
)
echo.
echo [2/2] Creating the upload ZIP, including hidden security files...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0package-hosting.ps1"
if errorlevel 1 (
  echo ZIP creation failed. Check PowerShell and try again.
  pause
  exit /b 1
)
echo.
echo SUCCESS!
echo File created: %CD%\planner-hosting-upload.zip
echo Upload the contents of this ZIP into your host's public_html folder.
echo Never upload the live PIN/config.php to GitHub.
pause
