@echo off
setlocal
cd /d "%~dp0"
call apps\mt5-bridge\CONSTRUIR.cmd
if errorlevel 1 exit /b %errorlevel%
call corepack pnpm test
if errorlevel 1 exit /b %errorlevel%
call corepack pnpm typecheck
if errorlevel 1 exit /b %errorlevel%
call corepack pnpm dist:win
endlocal
