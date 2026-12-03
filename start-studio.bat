@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "out\main\index.js" (
  call npm run build
)
start "" ".\node_modules\electron\dist\electron.exe" "."
