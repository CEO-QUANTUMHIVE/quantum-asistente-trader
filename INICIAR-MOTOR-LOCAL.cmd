@echo off
rem Arranca el motor de voz localmente en esta PC:
rem   ventana 1: API de tokens  (http://localhost:8082)
rem   ventana 2: agente worker  (conectado a LiveKit Cloud como "quantum-trader")
rem
rem Cerrar cualquiera de las dos ventanas apaga esa pieza. La otra sigue.
rem Cerrar las dos corta todo el motor hasta la proxima vez que corras esto.

setlocal
cd /d "%~dp0apps\motor-voz"

start "QH API de tokens" cmd /k .venv\Scripts\python.exe -m motor_de_voz.api
start "QH Agente voz"    cmd /k .venv\Scripts\python.exe -m motor_de_voz.agente start

endlocal
