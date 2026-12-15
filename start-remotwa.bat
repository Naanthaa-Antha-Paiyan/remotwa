@echo off
rem Starts the remotwa configurator from the already-built files (no dev server, no rebuilding).
rem Builds first only if web\dist is missing. Close this window to stop it.
cd /d "%~dp0web"
if not exist dist\index.html (
  echo Building the app once...
  call npm run build || (echo Build failed. & pause & exit /b 1)
)
start "" cmd /c "timeout /t 2 >nul & start chrome http://localhost:5173"
call npm run preview
