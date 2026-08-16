@echo off
setlocal
cd /d "%~dp0"
call corepack pnpm dev
endlocal
