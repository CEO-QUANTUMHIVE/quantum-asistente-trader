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

El grafo se reconstruye **solo, en cada commit**: hay un hook de post-commit
instalado (`graphify hook install`). Corre detached, así que `git commit` vuelve
enseguida; el log queda en `~/.cache/graphify-rebuild.log`.

Dos límites de ese hook, que ya nos costaron un grafo de una semana de viejo:

- **Sólo mira archivos de código.** Un cambio en `.md` —CLAUDE.md, el prompt, la
  base de conocimiento, los documentos de negocio— no dispara nada. Para eso va
  `graphify . --update` a mano.
- **`.git/hooks/` no se versiona.** Un clon nuevo del repo **no trae el hook**.
  El primer comando después de clonar es `graphify hook install`, o el grafo se
  queda clavado sin que nadie se entere.

Si dudás, mirá la fecha: `git log -1 --format=%cd` contra la de `graph.json`.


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

**Un lanzamiento fresco (copia local sin perfil de usuario persistido)
aterriza en "Nueva pestaña" vacía, sin ningún chart.** `window.TradingViewApi`
no existe hasta que algo navega esa pestaña a un gráfico real — verificado en
vivo el 2026-08-17 (Bloque 2). Dos consecuencias, ya corregidas:

- El filtro `/tradingview/i` (sin `.com`) para detectar el target CDP correcto
  hacía **falso positivo** contra la propia carpeta de la copia local
  (`...\QuantumTrader\TradingViewCDP\...`), conectando a la pestaña vacía en
  vez del gráfico y rompiendo cualquier llamada con
  `Cannot read properties of undefined (reading '_activeChartWidgetWV')`.
  Ahora exige `/tradingview\.com/i` en `tradingview-desktop.ts` y
  `conexiones.ts`.
- `ConexionesTrader.conectarTradingViewDesktop()` navega la pestaña nueva a
  `https://www.tradingview.com/chart/` por CDP (`Page.navigate`) si después
  de lanzar la app no aparece ningún chart — si no, "Conectar" nunca se
  resuelve solo para quien nunca tuvo TradingView Desktop abierto antes.

**La barra de tabs (Bloque 2, item 3) vive en un target CDP separado del
gráfico** (`app/window/index.html`), con conexión propia en
`TradingViewDesktop` (`*Tabs()`). El botón de cerrar una tab
(`button.close-tab-button`) no existe en el DOM hasta el hover — y React lo
escucha por `mouseover` (bubbles) vía delegación, no por `mouseenter`
(no bubbles). Con `mouseenter` el clic caía en el contenedor vacío y sólo
cambiaba de tab en lugar de cerrarla. Verificado en vivo el 2026-08-17: si
un futuro "revelar en hover" no funciona, sospechá primero de
`mouseenter` vs `mouseover`, no del selector.

Al diagnosticar un problema de conexión, revisá primero
`%APPDATA%\quantum-asistente-trader\diagnostico-tradingview.json` (y su
`.anterior.json`, generados solos al arrancar la app — Bloque 1 item 8):
versión del paquete TradingView, versión de Electron/Node/Windows, puerto y
flags del CDP. Compará los dos para ver qué cambió desde la última vez que
funcionaba, antes de asumir que el workaround se rompió.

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

Mismo espíritu aplicado a las herramientas del modelo (Bloque 1 item 6):
`ejecutarUna()` en `herramientas.ts` devolvía `{error: mensaje}` para
cualquier falla — un timeout de RPC y un error de aplicación eran
indistinguibles para el modelo. Ahora es un JSON tipado
(`RPC_TIMEOUT | RPC_ERROR | ELECTRON_ERROR | TRADINGVIEW_ERROR | MT5_ERROR |
VALIDATION_ERROR`, con `trace_id` por llamada) — ver
`apps/desktop/electron/main/errores-rpc.ts` y `_ejecutar()` en
`herramientas_escritorio.py`. Al agregar una herramienta nueva que dependa de
TradingView o MT5, envolvé la llamada externa con `como(promesa, ErrorTradingView)`
o `como(promesa, ErrorMt5)` en `servicio.ts` — si no, cualquier falla cae en
`ELECTRON_ERROR` por defecto y pierde la categoría real.

### 5. El JS de `tradingview-desktop.ts` viaja como string: el compilador no lo mira

Cada herramienta CDP arma un `(async function(){...})()` en un template
literal y lo manda por `Runtime.evaluate`. TypeScript ve un string. Una
variable sin interpolar no es un error de compilación: es un
`ReferenceError` en la página, en producción.

**Ya rompió**: `trader_dibujar_long_position` y `trader_dibujar_short_position`
usaban `entrada`, `sl` y `tp` como variables sueltas —sólo el `${entrada}` del
campo `price` estaba interpolado. Fallaron el **100% de las veces desde el día
que se escribieron**, y se publicaron en dos instaladores. En la app se veía
como *"Hubo un error al marcar la posición"*, que no apunta a nada.

- `apps/desktop/test/tradingview-dibujos.test.ts` corre el string de verdad
  contra un gráfico de mentira (`new Function('window', ...)` + stubs de
  `createShape`/`getAllShapes`). Sacándole el arreglo, falla con el mismo
  `ReferenceError` que se veía en producción.
- **Si agregás una herramienta que arme JS, agregale un test ahí.** Mockear la
  capa CDP no prueba nada: deja pasar el string como texto opaco.
- Ojo también con la geometría: el dibujo usa `Math.abs()`, así que un long con
  el stop arriba sale como un cuadro prolijo con el stop del lado equivocado.
  `servicio.ts` lo rechaza antes, con un mensaje que nombra la herramienta
  correcta para que el modelo se corrija solo.

### 6. Las herramientas del modelo se declaran en dos lados que pueden desincronizarse

El modelo (via Bedrock/LiveKit) solo puede pedir lo que
`apps/motor-voz/src/motor_de_voz/herramientas_escritorio.py` declara con
`@llm.function_tool`. Electron solo puede ejecutar lo que
`apps/desktop/electron/main/herramientas.ts` reconoce en su `switch`. Nada
avisaba si un lado se actualizaba y el otro no.

**Ya rompió una vez**: `trader_estado_mt5` estaba implementado en
`herramientas.ts` (y declarado en `HERRAMIENTAS_LIVE` para el camino directo
de Gemini) pero nunca se declaró del lado Python — el modelo jamás podía
pedirlo por el camino LiveKit/Bedrock. Encontrado el 2026-08-17 corriendo el
chequeo nuevo por primera vez, no por reporte de un usuario.

- `apps/desktop/scripts/verificar-herramientas-motor-voz.mjs` corre al
  inicio de cada build (igual que el chequeo del puente MT5) y **falla** con
  el nombre exacto de la herramienta que falta de cualquiera de los dos
  lados. No lo desactives.
- Genera `apps/desktop/out/diagnostico/herramientas-trader.generated.json`
  como subproducto de diagnóstico (no versionado).
- No reescribe `@llm.function_tool` ni fuerza una única fuente JSON — es
  deliberadamente liviano. Ver Bloque 1 item 5 del plan si eso cambia.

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

Estado esperado hoy (`npm test` en `apps/desktop`): **48 pasan, 0 fallan**.
El fallo que hubo antes en `electron/main/live/sesion-motor-voz.test.ts`
(`FakeRoom is not a constructor`) ya no reproduce -- verificado el 2026-08-17
corriendo la suite completa. Si vuelve a aparecer, no asumas que es el mismo
problema de siempre: investigalo de nuevo.

## El motor de voz corre en un servidor aparte — el código sí vive en este repo

El asistente de voz (Orbe, LiveKit) **no corre en la app de escritorio**. Es
una arquitectura de tres piezas separadas, en Google Cloud:

| Pieza | VM (zona `us-east1-b`) | Servicio | Qué hace |
| --- | --- | --- | --- |
| Servidor de tokens | `motor-voz-agente` | `quantum-trader-api.service` | Emite el JWT de LiveKit que pide la app (`QH_MOTOR_URL`, endpoint `/api/token`) |
| Agente de voz | `motor-voz-agente` (misma VM) | `quantum-trader-worker.service` | Se une a la sala, habla con Azure/OpenAI, genera la respuesta |
| Señalización | `livekit-quantumhive` | `livekit.service` (**no** `livekit-server`) | El WebSocket real de la sala (`wss://voz.quantumhive.com.ar`) |

El código que corren esos dos primeros servicios (paquete Python
`motor_de_voz`) está versionado en [apps/motor-voz](apps/motor-voz) — dejó de
editarse a mano por SSH. Para desplegar un cambio de código:
`powershell -ExecutionPolicy Bypass -File apps\motor-voz\DESPLEGAR-MOTOR-VOZ.ps1`
(sube `src/` → reinstala deps → reinicia los dos servicios → healthcheck).
Reinicia servicios en producción — correrlo sin una sesión de voz activa.

La config del agente —motor, modelo, claves de Azure/OpenAI— sigue viviendo
**sólo** en `/home/sergio/quantum-trader-worker/.env` del servidor, aparte del
código. No está en git, no está en `.env.example` (ver
`apps/motor-voz/.env.example` para los nombres de variable, sin valores), y
editarla no requiere el script de deploy — un simple
`sudo systemctl restart quantum-trader-worker.service` alcanza tras tocar el
`.env` a mano (ver `configurar-servidor-trader.py` en `apps/motor-voz/`).

Acceso: `gcloud compute ssh <vm> --zone=us-east1-b --tunnel-through-iap`.
**Usá siempre `--tunnel-through-iap`** — el SSH directo falla la mitad de las
veces en este entorno. Con comandos remotos, mantenelos simples: un `grep` con
pipes o comillas anidadas dentro de `--command` rompe el escapado entre bash
local, `gcloud` y la shell remota. Si necesita un pipe, hacelo en dos pasos.
`journalctl -f` (follow) corta el túnel en unos segundos; para mirar en vivo,
sondeá con `--since '1 minute ago'` cada rato en vez de seguir el stream.

### La respuesta sale por donde entró el mensaje

Lo que se escribe se contesta por escrito; lo que se habla, hablando. El
interruptor es `session.output.audio_enabled` y **no es un mute**:
livekit-agents resuelve `audio_output = session.output.audio if
session.output.audio_enabled else None` justo cuando crea cada respuesta
(`voice/agent_activity.py`), y con `None` ni siquiera llama al TTS. Un mensaje
escrito no gasta caracteres de Fish y el texto sale de una, sin ir al ritmo del
habla.

Vive en `apps/motor-voz/src/motor_de_voz/modalidad.py`, enganchado en
`agente.py` por dos lados:

- `RoomOptions(text_input=TextInputOptions(text_input_cb=modal.al_escribir))`
  intercepta lo que llega por `lk.chat` y apaga el audio antes de generar.
- el evento `user_input_transcribed` lo vuelve a encender apenas alguien habla.
  Ese evento, y no `on_user_turn_completed`, porque los motores de voz a voz
  (gemini/openai) no pasan por ese método: enganchado sólo ahí, quien escribiera
  una vez se quedaba sin voz para el resto de la sesión.

`modalidad.py` **no importa livekit a propósito** — así el test lo ejercita con
una sesión falsa. La transcripción queda siempre prendida: el que habla ve la
respuesta escrita en el chat igual que antes.

El interruptor se lee **una sola vez**, al crear la respuesta. Si hace falta
cambiar la modalidad de un turno, hay que hacerlo antes de `generate_reply` —
tocarlo después no cambia nada de lo que ya está en vuelo.

### La foto del gráfico dura un turno

Mientras haya pantalla compartida, **cada** mensaje del usuario —hablado o
escrito— se va con un cuadro adjunto. Ese mensaje **queda en el historial** — livekit-agents lo inserta en el chat context
(`voice/agent_activity.py`, `self._agent._chat_ctx.insert(new_message)`) y
**nada del framework saca las imágenes después**: no hay una sola mención de
`ImageContent` en toda la capa `voice/`.

Sin limpiarla, cada mirada se re-manda entera en todos los pedidos que siguen.
A 1280x720 son **1196 visual tokens** por foto (Claude cobra por parches de
28x28: `⌈1280/28⌉ × ⌈720/28⌉ = 46 × 26`), más o menos lo que pesa
`INSTRUCCIONES_TRADER`, repetido en cada turno hasta que se corta la sesión. Y
lo caro no es la plata: a la quinta mirada el modelo tiene cinco fotos del
mismo chart en momentos distintos y ninguna forma de saber cuál es la de ahora.

`apps/motor-voz/src/motor_de_voz/imagen.py` la borra apenas termina la
respuesta, enganchado en `speech_created` → `add_done_callback`. Se usa ese
momento y no el fin del turno porque el `SpeechHandle` recién se da por hecho
cuando terminaron **también las llamadas a herramientas** — que sí pueden
necesitar la imagen. `pegada_en()` además borra la anterior antes de anotar la
nueva, para el caso raro de un turno que adjunta foto y nunca llega a
contestar.

Lo que sobrevive es el texto: por eso `INSTRUCCIONES_TRADER` le pide al modelo
que deje escrito lo que vio. Si contesta "ok" y nada más, la información se
pierde con la foto.

**No hay heurística de palabras clave decidiendo cuándo mirar, y no la
vuelvas a poner.** La hubo, y no puede funcionar: "que vez" con z, "marcame
las veces que se salió de las bandas", "hay alguna posibilidad de scalping"
son todos pedidos de mirar y ninguno se parece al anterior. Cuando fallaba, el
modelo no decía "no veo" — describía el gráfico igual, con números de turnos
viejos. Llegó a decir *"el RSI está en 42"* con un **30,30** en pantalla,
porque el 42 era de veinte minutos antes. Adivinar la intención con `in` sobre
un string es el error de fondo: quien sabe si el mensaje habla del gráfico es
el modelo, y para saberlo necesita verlo. `pide_ver_grafico` sobrevive para un
solo trabajo sin riesgo — avisar que falta apretar Compartir cuando encima no
hay ningún cuadro que mandar.

### Incidente 2026-08-16: "conecta pero no contesta"

**Síntoma:** la app llega a "conectado", el micrófono prende, el chat de texto
manda el mensaje — y no responde nada, ni texto ni voz, sin ningún error visible
en la UI.

**Por qué el síntoma engaña:** `SesionRemota.enviarTexto()` en el renderer sólo
necesita que la sala de LiveKit conecte para no tirar error — eso pasa contra
`livekit.service`, que es independiente de si el modelo de voz funciona. El
fallo real ocurre un salto después, adentro del worker, que la UI nunca ve.

**Causa real** (encontrada leyendo `journalctl -u quantum-trader-worker.service`
por SSH, no adivinando): el worker recibía el mensaje, intentaba abrir la sesión
Realtime contra Azure OpenAI, y Azure devolvía `401`:

```
WSServerHandshakeError: 401, message='Invalid response status',
url='wss://<recurso>.openai.azure.com/openai/v1/realtime?model=<deployment>'
AgentSession is closing, cannot use generate_reply()
```

La sesión se cerraba antes de poder generar nada. La clave de Azure que estaba
configurada dejó de servir (dejó de andar entre las 07:54 y las 22:14 UTC del
mismo día, sin ningún cambio de código de por medio — confirmado con
`git diff` contra `live/`, `sesion-remota.ts`, etc., todo limpio).

**Arreglo:** el proyecto tiene **dos cuentas de Azure** (`az account list` las
muestra si ambas están logueadas). Hay que usar la que tiene crédito y cuota
real, no asumir cuál es. El recurso y el deployment con cuota aprobada pueden
no ser el modelo más nuevo — `az cognitiveservices usage list --location
<region>` te dice `limit` y `currentValue` reales por modelo; un modelo con
`limit: 0` no sirve aunque el deployment exista.

**Checklist para la próxima vez que cambien de proveedor de voz (Azure, OpenAI
directo, Gemini, lo que sea):**

1. `az account list` / revisar qué cuenta tiene crédito antes de nada.
2. `az cognitiveservices account list --subscription <id>` para ver qué recursos
   existen.
3. `az cognitiveservices account deployment list` para ver qué modelo está
   realmente desplegado (no lo que dice el nombre del deployment).
4. `az cognitiveservices usage list --location <region>` para confirmar cuota
   real, no sólo que el deployment "existe".
5. Editar `/home/sergio/quantum-trader-worker/.env` en el servidor —
   `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_KEY`
   (mapeo en [apps/motor-voz/src/motor_de_voz/config.py](apps/motor-voz/src/motor_de_voz/config.py)).
   Guardar backup antes de pisar el `.env` (`cp .env .env.bak-$(date +%s)`).
6. `sudo systemctl restart quantum-trader-worker.service`, después confirmar
   con `journalctl` que no hay `WSServerHandshakeError` ni ningún 401.
7. Probar de punta a punta: pedir un token real (`curl -X POST
   $QH_MOTOR_URL/api/token -H "X-Clave-Producto: <clave>"`) y mandar un mensaje
   real desde la app — no alcanza con que el servidor esté "activo", hay que
   ver una sesión real entrar al log.

No hace falta recompilar ni republicar el instalador por esto: es config de
servidor, la app de escritorio no cambia.

## Seguridad

- `.env` está en `.gitignore` junto con `.env.*`, salvo `.env.example`.
  Verificá antes de cualquier commit que no se coló.
- `.env.example` sólo lleva placeholders, nunca valores reales.
- `--no-sandbox` baja una defensa real de Chromium. Es inevitable para el CDP fuera
  del MSIX, pero esa copia es para operar con el asistente, no para navegar.
- El puente MT5 escucha sólo en `127.0.0.1` y exige un token por proceso.
  No lo expongas a la red ni le pases credenciales del broker.
- Bedrock usa el usuario IAM `quantum-trader-bedrock` (policy
  `BedrockInvokeClaudeVerificados`, acotada a `bedrock:InvokeModel` sobre
  Opus 4.5 y Sonnet 4.5), nunca las credenciales root de la cuenta AWS. Para
  rotar la access key, ver `apps/motor-voz/README.md`.
