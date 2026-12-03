@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 MatrixBrowser Studio 防关联环境与多平台自动发布客户端...
if not exist "out\main\index.js" (
  call npm run build
)
start "" ".\node_modules\electron\dist\electron.exe" "."
