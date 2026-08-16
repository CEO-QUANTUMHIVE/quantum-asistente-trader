@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv-build\Scripts\python.exe" py -m venv .venv-build
if errorlevel 1 exit /b %errorlevel%
call .venv-build\Scripts\python.exe -m pip install -r requirements-build.txt
if errorlevel 1 exit /b %errorlevel%
call .venv-build\Scripts\pyinstaller.exe --noconfirm --onefile --hidden-import MetaTrader5 --hidden-import numpy --name quantum-mt5-bridge quantum_mt5_bridge.py
if errorlevel 1 exit /b %errorlevel%
endlocal
