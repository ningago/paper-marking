@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\katex\dist\katex.min.js (
  call npm.cmd ci --omit=optional --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:failed
echo Check Node.js 24.14+ and npm. See README.md for details.
pause
exit /b 1
