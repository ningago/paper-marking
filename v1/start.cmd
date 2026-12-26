@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if exist "runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a===24&&b>=14?0:1)" >nul 2>&1
if errorlevel 1 goto missing
if not exist "node_modules\katex\dist\katex.min.js" goto install
if not exist "node_modules\pdfjs-dist\build\pdf.worker.min.mjs" goto install
goto launch
:install
if exist "runtime\node.exe" goto damaged
echo 正在安装网页依赖，首次安装需要连接网络…
call npm.cmd ci --omit=optional --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto failed
:launch
if not defined PM_OPEN set "PM_OPEN=1"
echo 请保留本窗口，停止服务请按 Ctrl+C。
node --env-file-if-exists=.env server.mjs
if errorlevel 1 goto failed
exit /b 0
:missing
echo 请使用 Windows 免安装包，或安装 Node.js 24.14 及以上的 24.x 版本。
goto failed
:damaged
echo 便携包文件缺失，请完整解压后重试。
:failed
echo 启动未完成，请查看上方提示。
pause
exit /b 1
