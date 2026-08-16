# Quantum Asistente Trader — reglas del repo

## Empezá por el grafo, no por los archivos

`graphify-out/` trae un grafo de conocimiento del repo ya construido: 605 nodos,
973 aristas, 38 comunidades. Antes de explorar a mano, consultalo:

```
graphify query "como conecta la app con TradingView Desktop"
graphify explain "TradingViewDesktop"
graphify path "ConexionesTrader" "AdaptadorMt5"
```

- `GRAPH_REPORT.md` — informe legible con god nodes y conexiones no obvias
- `graph.html` — grafo interactivo, se abre en el navegador sin servidor
- `graph.json` — datos crudos para GraphRAG

Reconstruir tras cambios grandes: `graphify . --update`.

Comunidades clave para el trabajo de conexiones: *Servicio Trader y MT5* (63
nodos), *Canales IPC y conexiones* (47), *Puente MT5 Python* (28), *Cliente CDP
TradingView* (17) y *Copia local de TradingView*.


Objetivo del producto: **el usuario final no configura nada**. Instala, aprieta
Conectar y funciona. Cualquier cambio que agregue un paso manual para el usuario
va en contra del producto.

## Trampas ya resueltas — no volver a pisarlas

### 1. El puente MT5 se compila aparte y puede quedar viejo

`apps/mt5-bridge/quantum_mt5_bridge.py` se empaqueta como
`apps/mt5-bridge/dist/quantum-mt5-bridge.exe` (PyInstaller) y el instalador lo
lleva como `extraResources`.

**Ya rompió una vez**: el `.exe` empaquetado era anterior al soporte de `--path`.
`argparse` lo rechazaba con código 2 y el proceso moría antes de abrir el puerto.
La app decía "el puente no pudo enlazarse con el terminal" — un síntoma que no
apunta a la causa. Se perdieron horas ahí.

- Si tocás el `.py`, **recompilá**: `apps\mt5-bridge\CONSTRUIR.cmd`
- El `.exe` **sí está versionado** (excepción explícita en `.gitignore`), para que
  quien clone no necesite Python ni PyInstaller.
- `apps/desktop/scripts/verificar-puente-mt5.mjs` corre al inicio de cada build y
  **falla** si el `.exe` falta o quedó atrás del `.py`. No lo desactives.

### 2. TradingView Desktop es MSIX y no acepta argumentos

No existe instalador clásico: el download de `tradingview.com/desktop/` es un
`.msix` que instala en `C:\Program Files\WindowsApps\`.

**Lo que NO funciona** (probado, no volver a intentar):

| Intento | Resultado |
| --- | --- |
| `spawn` directo sobre el exe en WindowsApps | `EPERM` |
| `cmd /c start` | Access denied |
| `explorer.exe shell:AppsFolder\<AUMID>` | Abre, pero descarta los argumentos |
| Activación COM (`ActivateApplication`) | No abre |
| `Invoke-CommandInDesktopPackage` | `0x800704C7` aun con admin y Developer Mode |

**Lo que sí funciona** (`tradingview-copia-local.ts`): los archivos de WindowsApps
**se pueden leer** por ruta exacta aunque no se puedan ejecutar ni listar. Se copia
el paquete con `robocopy` a `%LOCALAPPDATA%\QuantumTrader\TradingViewCDP` y se
ejecuta esa copia, que es un Electron común.

Fuera del contenedor MSIX el sandbox de Chromium no arranca: el proceso GPU muere
con `0x80000003` y los renderers quedan en pantalla de crash. Por eso hacen falta
**`--no-sandbox` y `--disable-gpu-sandbox`**. Sin ellos el CDP abre pero el gráfico
nunca carga — es el error que más confunde, porque el puerto 9222 responde.

No toques `icacls` sobre WindowsApps: falla y puede romper el servicing del paquete.

### 3. La app corre desde `out/`, no desde el fuente

Editar TypeScript no cambia nada hasta compilar. **Ya pasó**: se depuró contra un
`out/main/index.js` viejo que todavía tenía la activación COM.

- Después de tocar `electron/`: `npm run build` (en `apps/desktop`)
- Para el instalador: `npm run dist:win`
- Al diagnosticar, **verificá primero la fecha de `out/main/index.js`** contra el
  fuente. Es el primer chequeo, no el último.

### 4. Errores tragados = horas perdidas

`Mt5Local.estadoSeguro()` tenía un `catch {}` vacío y el throw final era genérico,
así que el motivo real que devolvía MT5 nunca llegaba a la UI. No hubo diagnóstico
posible hasta arreglarlo.

**Regla**: si capturás un error para reintentar, guardá el último motivo y
propagalo en el mensaje final. Un mensaje genérico en una ruta de red o de proceso
externo es un bug, no un detalle de estilo.

## MetaTrader 5: permisos

`operacionPermitida` combina dos banderas distintas. Cuando da `false`, medí cuál
de las dos falla antes de tocar código:

- `terminal_info().trade_allowed` → botón **Algo Trading** del terminal
- `account_info().trade_allowed` → permiso del **broker** (no se arregla desde acá)

Diagnóstico rápido (el venv de build sí tiene el módulo):

```
apps\mt5-bridge\.venv-build\Scripts\python.exe
>>> import MetaTrader5 as mt5; mt5.initialize(); mt5.terminal_info().trade_allowed
```

El puente **levanta MT5 por su cuenta** (`mt5.initialize()` lanza el terminal), así
que no le exijas al usuario tenerlo abierto. Alcanza con que esté instalado.

## Tests

- **No hagas que un test dispare procesos reales.** El test de Microsoft Store
  estuvo roto desde que se escribió porque llamaba PowerShell de verdad y se
  pasaba del timeout. Inyectá las dependencias (`prepararEjecutableTradingView`,
  `iniciarProceso`, `fetchImpl`, `detectarTerminalMt5`).
- Para bucles con `setTimeout`, usá `vi.useFakeTimers()` +
  `advanceTimersByTimeAsync`, si no el test tarda lo que tarda el bucle.

**Fallos preexistentes conocidos** (no los causaste vos):
`electron/main/live/sesion-motor-voz.test.ts` — 5 tests fallan por un mock de
LiveKit mal construido (`FakeRoom is not a constructor`). Pendiente de arreglar.

Estado esperado hoy: **43 pasan, 5 fallan**.

## Seguridad

- `.env` está en `.gitignore` junto con `.env.*`, salvo `.env.example`.
  Verificá antes de cualquier commit que no se coló.
- `.env.example` sólo lleva placeholders, nunca valores reales.
- `--no-sandbox` baja una defensa real de Chromium. Es inevitable para el CDP fuera
  del MSIX, pero esa copia es para operar con el asistente, no para navegar.
- El puente MT5 escucha sólo en `127.0.0.1` y exige un token por proceso.
  No lo expongas a la red ni le pases credenciales del broker.
