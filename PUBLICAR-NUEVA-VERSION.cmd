@echo off
REM Compila el instalador y lo publica en el repo publico de descargas.
REM La landing apunta a una URL fija que siempre sirve la ultima version.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\publicar-version.ps1" %*
pause
