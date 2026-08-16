@echo off
REM Abre TradingView Desktop con el canal CDP (puerto 9222) para Quantum Trader.
REM El paquete MSIX no acepta argumentos, asi que se ejecuta una copia local.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\abrir-tradingview-cdp.ps1"
