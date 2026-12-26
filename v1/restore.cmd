@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if exist "runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
echo 请先停止知卷服务。
node --env-file-if-exists=.env tools/admin.mjs restore
set "result=%errorlevel%"
pause
exit /b %result%
