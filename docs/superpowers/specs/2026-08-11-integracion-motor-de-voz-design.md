# Integración del motor de voz Azure GPT (SOLO-MOTOR-DE-VOZ) en Quantum Assistant

- Fecha: 2026-08-11
- Autor: brainstorming (assistant) + aprobación de Sergio
- Estado: propuesto — pendiente de revisión por el usuario
- Rama de trabajo: `feature/motor-de-voz-azure-gpt` (creada desde `agent/navegador-integrado`, no toca `main`)
- Repos involucrados:
  - `https://github.com/CEO-QUANTUMHIVE/QUANTUM-ASISTENTE-` (este repo, integración)
  - `https://github.com/CEO-QUANTUMHIVE/SOLO-MOTOR-DE-VOZ-` (proveedor, no se modifica)
- Skill que se usará después: `writing-plans`

## 1. Resumen y motivación

Hoy Quantum Assistant conversa por voz usando **Gemini Live vía WebSocket directo** a Vertex AI, autenticándose con `gcloud auth print-access-token` corriendo en la PC del usuario (`electron/main/live/credenciales.ts`). Esto (a) obliga a cada usuario final a tener una cuenta de Google Cloud activa, (b) deja la credencial personal de Vertex del dueño del proyecto en máquinas ajenas y (c) consume créditos de Vertex.

`CEO-QUANTUMHIVE/SOLO-MOTOR-DE-VOZ-` es un **worker Python de LiveKit** que se configura por `MOTOR=`. Para `MOTOR=openai` se conecta a **OpenAI Realtime vía Azure** — coloquialmente "Azure GPT Real-Time" o "voz GPT" — usando `livekit.plugins.openai.realtime.RealtimeModel.with_azure(...)`. Voz-a-voz, autenticación persistente del lado servidor, sin credenciales en la PC. El motor expone un endpoint HTTP `POST /api/token` que devuelve un JWT de LiveKit con un nombre de sala fijo, autenticado por `X-Clave-Producto`.

> **Vocabulario**: en este spec "voz GPT" / "Azure GPT Real-Time" / "MOTOR=openai" se usan como sinónimos para el mismo motor conversacional (Azure-hosted GPT-4o Real-Time). No confundir con "TTS clásico" ni con "GPT-SoVITS".

La integración reemplaza el transporte de audio (in + out) y la sesión Live de la app Electron por una sesión LiveKit contra ese worker remoto. La autenticación de Google desaparece de la PC del usuario: la Electron solo necesita la URL del motor y una clave de producto.

**Fuera de alcance en este pase** (acordado con el usuario):

- La visión de pantalla se **romperá** porque OpenAI Realtime (vía Azure) no toma imágenes en esta sesión. No se borra código de visión — solo se documenta y se prueba que la app sigue arrancando sin errores cuando `vision === false`. La redesign de visión (usando visión del navegador como sugirió el usuario) se trabaja en otro pase.
- `SesionTexto` (REST plano a Vertex) **se deja intacta** por ahora. Sigue usando Vertex directo con `gcloud` para generar respuestas de texto (no consume audio). El motor remoto podría recibir texto en una iteración futura; está fuera de este alcance.
- Las **voces disponibles en la UI** se cambian: pasan de las 8 voces de Gemini Live a las 10 voces de OpenAI Realtime documentadas en el motor (`alloy, ash, ballad, coral, echo, sage, shimmer, verse, marin, cedar`). El `NOMBRE_VOZ` (mapeo a apodos en español) se regenera para esas voces con el mismo criterio.
- **No se agregan features** nuevas (no asistente de pagos, no auth de productos, no telemetría). Solo se reemplaza el motor de voz.

## 2. Arquitectura

```
┌────────────────────── Electron en la PC del usuario ──────────────────────┐
│ Renderer (orbe)                Preload               Main (Node)           │
│  getUserMedia 16 kHz ─►  qh.enviarAudio(pcm) ─► ipcMain.on('orbe:audio')   │
│                                                                      │     │
│  AudioContext 24 kHz ◄─ qh.alAudio(pcm) ◄─ webContents.send           │     │
│                                                     ('orbe:audio-modelo')│
│                                                                  │  │     │
│                                                                  ▼  ▼     │
│                                                 ┌────────────────────────┐│
│                                                 │ SesionMotorVoz (nuevo) ││
│                                                 │ Misma API que SesionLive││
│                                                 └─────────────┬──────────┘│
└───────────────────────────────────────────────────────────────┼─────────┘
                                              wss://<tu-livekit> + token JWT
                                                                  │
                                                  GET /api/token │ (producto)
                                                                  │
                                                  ┌───────────────▼─────────┐
                                                  │ Worker remoto           │
                                                  │ MOTOR=openai (Azure GPT)│
                                                  │ SOLO-MOTOR-DE-VOZ       │
                                                  └───────────────┬─────────┘
                                                                  │
                                                  Azure OpenAI   │ Realtime API
```

**Cambios topología sobre la rama actual:**

- Se borra `electron/main/live/credenciales.ts` (no hay más `gcloud`).
- `electron/main/live/sesion.ts` se reemplaza por `electron/main/live/sesion-motor-voz.ts` que envuelve `livekit-client`. Mantiene **idéntica firma pública** y los mismos eventos que ya consume el resto del código.
- `electron/main/index.ts` cambia los imports correspondientes. La lectura de variables de entorno pasa de `GCP_*` a `QH_*`.
- Todo lo demás — orbe, herramientas, navegador, inactividad, bandeja, atajo, renderers, CSS, IPC contract — **queda intacto**.

## 3. Componentes

### 3.1 `electron/main/live/sesion-motor-voz.ts` (nuevo)

Reemplaza a `sesion.ts`. La clase exportada se llama **`SesionLive`** (mismo nombre, para no tocar call-sites en `electron/main/index.ts`). API pública idéntica a la `SesionLive` actual:

```ts
export class SesionLive extends EventEmitter {
  estados: 'cerrada' | 'conectando' | 'lista' | 'error' = 'cerrada';
  conectar(): Promise<void>;
  desconectar(): Promise<void>;
  enviarAudio(pcm: Buffer): void;        // 16-bit LE, 16 kHz, mono
  enviarCuadro(jpeg: Buffer): void;      // firma conservada; queda no-op en este pase
  enviarTexto(texto: string): void;      // saludoVoz / preguntas sin mic
  responderHerramientas(id: string, resultado: unknown): void;
}
```

Eventos que emite: `'estado' | 'lista' | 'texto' | 'audio' | 'transcripcion-usuario' | 'herramientas' | 'turno-fin' | 'interrumpido' | 'error'`. **Se mantiene el nombre del evento `audio`** aunque ahora se dispare a partir de un mensaje del data channel (no a partir de un track), para que `index.ts:173` no cambie.

Flujo interno:

1. `conectar()` hace `POST ${QH_MOTOR_URL}/api/token` con header `X-Clave-Producto: ${QH_CLAVE_PRODUCTO}` y body `{ usuario: ${QH_USUARIO || 'usuario'} }`. La respuesta es `{ token, url, sala, agente }`.
2. Crea `new Room({ adaptiveStream: true, dynacast: true })` desde `livekit-client`. Espera `RoomEvent.Connected` o falla.
3. `localParticipant.setMicrophoneEnabled(true)` con un `MediaStreamTrack` armado a partir del PCM que llega por IPC `orbe:audio`. Ver §4.1 sobre cómo se mantiene el `Microfono` del renderer sin cambios.
4. **No** se suscribe a `RoomEvent.TrackSubscribed` en este pase — el audio del modelo viaja por data channel como PCM crudo (ver §4.2).
5. En `RoomEvent.DataReceived`: parsea JSON con el esquema definido en §4.3 y emite el evento que corresponda. Si `tipo === 'audio'`, decodifica `pcm` base64 a `Buffer` y emite `'audio'` (compatible con `index.ts:173`).

### 3.2 `electron/main/live/configuracion.ts` (nuevo, ~30 LOC)

Lee y valida:

- `QH_MOTOR_URL` (sin default — debe estar; rechaza con `FaltaMotorUrlError`).
- `QH_CLAVE_PRODUCTO` (sin default — idem `FaltaClaveProductoError`).
- `QH_USUARIO` (default `'usuario'`).

Función pura, exporta `cargarConfiguracion(): { motorUrl, claveProducto, usuario }`.

### 3.3 `electron/main/live/credenciales.ts` (eliminado)

Se borra. Se importa nada más del archivo nuevo `configuracion.ts`. Los call-sites de `obtenerToken()` / `SinCredencialesError` en `sesion.ts` desaparecen con ese archivo. `FaltaClaveProductoError` toma su lugar en la API pública de errores.

### 3.4 `electron/main/index.ts` (mod)

- Quita import de `./live/credenciales`.
- El import `./live/sesion` se reemplaza por `./live/sesion-motor-voz` (mismo nombre de símbolo `SesionLive`, distinto archivo).
- `configuracion()` (función local de `index.ts:131-138`) deja de leer `GCP_*`; lee `QH_*` vía `cargarConfiguracion()` del nuevo `electron/main/live/configuracion.ts`.
- Los handlers `ipcMain.handle('orbe:conectar')`, `('orbe:probar-voz')`, `('orbe:elegir-voz')` **no se modifican en su cuerpo** — siguen llamando a `sesion.conectar() / .desconectar() / .enviarTexto(...)` como antes.
- Se valida la config al boot: si falta `QH_MOTOR_URL` o `QH_CLAVE_PRODUCTO`, el orbe muestra el mensaje correspondiente vía `webContents.send('orbe:error', ...)`.

### 3.5 `src/orbe/audio.ts` (intacto)

`Microfono` y `Reproductor` **no se modifican**. La ruta elegida en §4.2 entrega el audio del modelo por el canal IPC ya existente `orbe:audio-modelo` (PCM 16-bit LE 24 kHz), que es exactamente lo que `Reproductor.encolar(...)` ya consume.

### 3.6 `electron/canales.ts` (mod mínimo)

- `VOCES_DISPONIBLES` pasa de las 8 voces Gemini a las 10 voces OpenAI Realtime: `['alloy','ash','ballad','coral','echo','sage','shimmer','verse','marin','cedar']`.
- `NOMBRE_VOZ` se regenera con esos IDs (apodos en español consistentes con los ya documentados en `motores.py` del motor: `Bruno`, `Facu`, `Santi`, `Juli`, `Lauti`, `Flor`, `Vale`, `Thiago`, `Pili`, `Caro`).
- Constantes de audio (`AUDIO.entradaHz=16000`, `salidaHz=24000`) **no se tocan**.
- **No** se agregan canales IPC nuevos. La ruta data-channel entrega el audio por el mismo canal `orbe:audio-modelo` ya existente.

### 3.7 Voz default y `saludoVoz`

El worker remoto tiene `OPENAI_VOICE` en su `.env` y `LIVEKIT_AGENT_NAME=quantum-asistente` (ver §7). `index.ts:296-302` sigue enviando `saludoVoz(voz)` como texto en cada conectar (igual que hoy). El worker mapea `OPENAI_VOICE` a la voz Azure GPT configurada.

## 4. Datos y formato

### 4.1 Audio in (mic → motor)

Mismo path que hoy:

```
Microfono (renderer, src/orbe/audio.ts:44-100)
  └► Orbe.tsx:178 → qh.enviarAudio(pcm) → IPC orbe:audio
  └► ipcMain.on('orbe:audio') en index.ts:316-324
  └► SesionLive.enviarAudio(Buffer.from(pcm))
```

El nuevo `SesionLive.enviarAudio()` (en `sesion-motor-voz.ts`) acumula los PCM que llegan por IPC en un `Float32Array`, y los entrega al `LocalAudioTrack` que `livekit-client` publicó al conectarse. Frames cada ~20 ms para mantener baja latencia sin saturar IPC.

### 4.2 Audio out (motor → speakers)

**Decisión**: ruta **data-channel + PCM crudo** (la alternativa más simple entre las dos discutidas). Justificación:

- El usuario quiere minimizar reescritura del renderer y del stack de audio.
- `Reproductor` (`src/orbe/audio.ts:102-162`) ya consume PCM 16-bit LE 24 kHz por IPC y esa ruta está validada.
- LiveKit decodifica el audio opus en el `Room` del cliente; pedimos al worker que nos lo mande ya en PCM 24 kHz por data channel (un mensaje JSON con la carga base64) para evitar una capa de decode nueva en renderer.
- Costo: ~30% más ancho de banda. Aceptable.

Concretamente:

- El worker publica por `localParticipant.publishData(...)` mensajes JSON:
  ```ts
  type MensajeAudio = {
    tipo: 'audio';
    pcm: string;          // base64 de PCM 16-bit LE mono, 24 kHz
    muestra: number;      // contador monotónico para depuración
  };
  ```
- El motor (`livekit-agents`) trae esto "gratis" como gancho en `AgentSession.on('audio')`; basta con un adaptador de ~20 LOC en el worker que haga `publishData(JSON.stringify({tipo:'audio', pcm: b64, muestra: i++}))`. **Esa modificación es del lado del repo SOLO-MOTOR-DE-VOZ- y queda fuera de este pase** — pedimos al usuario que la suba como PR aparte en ese repo. Mientras tanto, **fallback**: si el data channel no trae audio, el audio del modelo no se reproduce. La app sigue siendo usable por texto.

### 4.3 Texto / transcripciones / tools (data channel)

Esquema canónico, parte del contrato:

```ts
type MensajeWorker =
  | { tipo: 'texto';           datos: { texto: string; completo: boolean } }
  | { tipo: 'transcripcion';   datos: { texto: string; completo: boolean; rol: 'usuario'|'modelo' } }
  | { tipo: 'herramientas';    datos: { llamadas: Array<{ id: string; nombre: string; args: unknown }> } }
  | { tipo: 'turno-fin' }
  | { tipo: 'interrumpido' }
  | { tipo: 'error';           datos: { mensaje: string } };

type MensajeElectron =
  | { tipo: 'texto-modo';            datos: { texto: string } }
  | { tipo: 'herramientas-respuesta';datos: { id: string; resultado: unknown } };
```

Mensajes electron→worker se publican con `localParticipant.publishData(JSON.stringify(...), { reliable: true })`.

Las **herramientas siguen ejecutándose en Electron** (`electron/main/herramientas.ts`) — el worker no las ejecuta, solo retransmite el `function call` de OpenAI Azure GPT y espera la respuesta por data channel. Esto preserva el `HERRAMIENTAS_LIVE` schema actual (`electron/main/herramientas-definicion.ts`) **sin cambios**.

### 4.4 Si la ruta data-channel no es viable

Si el adaptador en el worker (ver §4.2) no sale a tiempo, **fallback explícito**: el audio del modelo **no se reproduce** en este pase, pero el LLM sigue contestando por texto en el log del orbe. La app sigue arrancando. Documentamos esto explícitamente en el README y lo marcamos como `// TODO audio fuera-de-banda`. No se cambia la ruta: no se cae a WebSocket a Vertex ni se intenta un transport alternativo en este pase.

## 5. Manejo de errores

| Caso | Comportamiento |
|---|---|
| `QH_MOTOR_URL` no configurada | `cargarConfiguracion()` rechaza con `FaltaMotorUrlError`. `index.ts` loguea y `webContents.send('orbe:error', 'Falta la URL del motor de voz')`. |
| `QH_CLAVE_PRODUCTO` no configurada | Igual con `FaltaClaveProductoError` y mensaje "Falta la clave de producto (QH_CLAVE_PRODUCTO)". |
| `MOTOR_URL` inalcanzable | `fetch('/api/token')` falla → `SesionLive.conectar()` rechaza. Renderer ve `'error'`. Sin auto-retry (el usuario decide reintentar). |
| 401 del endpoint `/api/token` | "Producto no autorizado. Verificá la clave". Sin retry. |
| WebSocket LiveKit cae (no intencional) | `RoomEvent.Disconnected` con `reason !== 'client initiated'` → reconectar con backoff 2s, igual que `sesion.ts:206-212` actual. |
| Worker publica `tipo:'error'` | `SesionLive.emit('error', mensaje)` → `webContents.send('orbe:error', mensaje)` (mismo flujo que hoy). |
| Audio del modelo no llega (data channel no entrega 'audio') | App sigue funcionando por texto; log de `orbe:error` indica "sin audio del modelo". Documentado en README; el usuario decide si pulsa "reconectar". |
| `electron-vite` no encuentra `livekit-client` | El paquete se agrega a `apps/desktop/package.json` antes del primer `pnpm dev`. Si falta, `npm install` lo trae. |

`SinCredencialesError` se elimina. `FaltaClaveProductoError` toma su lugar.

## 6. Testing

### 6.1 Unit (Vitest, sin red)

- `electron/main/live/configuracion.test.ts` (nuevo): valida que `cargarConfiguracion()` rechace con `FaltaMotorUrlError` y `FaltaClaveProductoError` cuando correspondan, y devuelva los valores correctos si están.
- `electron/main/live/sesion-motor-voz.test.ts` (nuevo): mock manual de `livekit-client` (solo necesitamos `Room`, no la lib entera). Verifica que:
  - `conectar()` llama al endpoint correcto con los headers correctos.
  - Si `/api/token` devuelve 401, `conectar()` rechaza con mensaje legible.
  - En `RoomEvent.DataReceived`, emite `'texto'`, `'transcripcion-usuario'`, `'herramientas'`, `'turno-fin'`, `'interrumpido'`, `'error'` según el esquema JSON.
  - `desconectar()` llama a `Room.disconnect()`.

### 6.2 Smoke (`scripts/probar-sesion-motor-voz.ts`, nuevo)

Reescribe `scripts/probar-sesion.ts` para usar `SesionLive` (el nuevo) sin Electron, contra el motor local + `livekit-server --dev`. **Requiere**:

- `livekit-server --dev` corriendo local.
- `QH_MOTOR_URL=http://localhost:8080` y `QH_CLAVE_PRODUCTO=<la del .env>` configuradas.
- `MOTOR=openai` con credenciales Azure en `.env` del worker.

Asserts: token se obtiene, `Room` conecta, llega un mensaje de data channel `tipo:'texto'` con `completo: true`, llega un mensaje `tipo:'turno-fin'`. **No** asserta audio todavía (depende del PR del worker).

Sigue siendo manual, no parte de `pnpm test`.

### 6.3 Test existente roto

`apps/desktop/test/capture.test.ts:3` importa `../test/stubs/electron.js` que **no existe**. Crear `test/stubs/electron.ts` mínimo con la firma de `NativeImage` que el test usa (o eliminar el import si el test no lo usa realmente). Decisión en el plan; lo más probable es crear el stub.

### 6.4 E2E Electron

No se agrega en este pase. El harness manual sigue siendo `QH_SNAPSHOT_DIR` (snapshots de regresión visual).

### 6.5 Aceptación manual (checklist)

1. Worker local con `MOTOR=openai` + Azure GPT creds, `livekit-server --dev` corriendo, API token arriba.
2. `pnpm dev` levanta la app sin errores.
3. Decir "hola" por mic → ver transcripción en el orbe.
4. Escuchar respuesta del modelo con voz Azure GPT (si el PR del worker está mergeado; si no, ver respuesta en texto).
5. Pedir "abrí https://example.com" → el navegador cuántico lo abre y muestra la página.
6. Cambiar voz a `marin` y luego a `alloy` → ambas reproducen.
7. Apagar visión en el orbe sigue funcionando (no la activamos en este pase).
8. Ctrl+Shift+F12 sigue frenando todo.

## 7. Configuración / entrega

### Variables en la PC del usuario

- `QH_MOTOR_URL` — URL pública del API de tokens del worker (`https://motor.quantumhive.com` en prod, `http://localhost:8080` en dev).
- `QH_CLAVE_PRODUCTO` — clave entregada por el operador del worker. Sin default; requerida.
- `QH_USUARIO` — opcional, default `usuario`. Aparece en los logs del worker.

### Variables en el worker remoto (no en este repo)

```bash
MOTOR=openai
LIVEKIT_URL=wss://<tu-livekit>
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
LIVEKIT_AGENT_NAME=quantum-asistente
OPENAI_API_KEY=...                          # o AZURE_OPENAI_API_KEY
AZURE_OPENAI_ENDPOINT=https://<recurso>.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=gpt-realtime        # o el deployment que tengas
OPENAI_REALTIME_MODEL=gpt-realtime          # el plugin detecta con with_azure()
OPENAI_VOICE=marin
PRODUCTOS={"quantum-asistente": "<clave-larga>"}
AGENTE_PROMPT_ARCHIVO=prompts/quantum-asistente.md
```

Si el deployment de Azure Real-Time da `InsufficientQuota` con `gpt-realtime`, usar `gpt-realtime-mini` (cuota donde la anterior no tiene). El motor ya lo soporta como default `gpt-realtime-2.1-mini`.

Deploy del API y del worker donde ya tienen el motor corriendo. **Antes de mergear esta rama, ese deploy debe estar vivo en una URL accesible para la PC del desarrollador.**

### Lo que se commitea

- `apps/desktop/electron/main/live/sesion-motor-voz.ts` (nuevo).
- `apps/desktop/electron/main/live/configuracion.ts` (nuevo).
- `apps/desktop/electron/main/live/configuracion.test.ts` (nuevo).
- `apps/desktop/electron/main/live/sesion-motor-voz.test.ts` (nuevo).
- `apps/desktop/electron/main/live/sesion.ts` (eliminado en este pase; el viejo se borra junto con el archivo de credenciales).
- `apps/desktop/electron/main/live/credenciales.ts` (eliminado).
- `apps/desktop/electron/main/index.ts` (mod).
- `apps/desktop/electron/canales.ts` (mod mínimo).
- `apps/desktop/electron/preload/index.ts` (mod menor si aplica la ruta data-channel + PCM).
- `apps/desktop/package.json` (agrega `livekit-client`).
- `apps/desktop/.env.example` (mod — `QH_MOTOR_URL`, `QH_CLAVE_PRODUCTO`, `QH_USUARIO`; elimina `GCP_*`).
- `apps/desktop/scripts/probar-sesion-motor-voz.ts` (nuevo, reemplaza al viejo).
- `apps/desktop/test/stubs/electron.ts` (nuevo, fix del test roto de capture).
- `docs/superpowers/specs/2026-08-11-integracion-motor-de-voz-design.md` (este spec, ya commiteado al crear la rama).
- `apps/desktop/README.md` (mod — documenta las variables nuevas y el fallback "sin audio del modelo").

### Lo que NO se commitea

- Cualquier cambio a `src/orbe/audio.ts` (renderer).
- Cualquier cambio al `NavegadorQuantum`.
- Cualquier cambio a `herramientas.ts` o `herramientas-definicion.ts`.
- Cualquier cambio al `iniciar-quantum.cmd`, `INICIAR-QUANTUM-ASSISTANT.ps1`.
- Cambios a `apps/desktop/electron-builder` config.

## 8. Cosas que NO se cambian (recordatorio)

- `Microfono` y `Reproductor` en `src/orbe/audio.ts` — `Microfono` intacto; `Reproductor` **intacto** porque la ruta data-channel entrega PCM por `orbe:audio-modelo`, ruta que ya consume.
- El contrato IPC existente (`electron/canales.ts`). La ruta elegida en §4.2 no agrega canales nuevos.
- `SaludoVoz`, `elegirVoz`, `probarVoz`, `frenar`, `expandir`, `listarFuentes`, `elegirFuente`. Todo igual.
- `NavegadorQuantum` y `herramientas.ts`. La Electron sigue siendo quien ejecuta las tools; el worker solo retransmite.
- `ControlInactividad` (`electron/main/inactividad.ts`). El temporizador sigue funcionando con la nueva `SesionLive` porque los eventos `'lista'`, `'error'`, `'turno-fin'` se mantienen.
- `SesionTexto` (`electron/main/live/sesion-texto.ts`) — **intacta** en este pase. Marcamos como `// TODO pasar por motor remoto si se quiere auditar/limitar`.
- `electron-builder`, scripts de inicio, firma digital, distribución (todo eso sigue siendo "etapa siguiente del producto" del README).

## 9. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Latencia adicional por el camino LiveKit (vs. WebSocket a Vertex) | Medir con `QH_INSTRUMENTAR_LATENCIA=1`. Esperado: +30–80 ms vs. el actual. Aceptable. |
| El PR de data-channel en SOLO-MOTOR-DE-VOZ- **no se mergea** a tiempo | Fallback explícito en §4.4: el audio del modelo no se reproduce, pero el texto sí. App sigue siendo usable. |
| `livekit-client` agrega ~150 KB al bundle | Aceptable, va en `out/main` (main process), no penaliza renderer. |
| CSP de `src/orbe.html` no permite `connect-src` al motor | Sumar el host de `QH_MOTOR_URL` al `connect-src`. Documentado en §3.4 y §7. |
| Voz Gemini por defecto (`Puck`) ya no existe | `electron/canales.ts` se actualiza; el `NOMBRE_VOZ` mapea a voces OpenAI. Si el usuario tenía `Puck` elegido, al primer arranque se le ofrece `marin` como default. |
| `SesionTexto` sigue gastando Vertex | Documentado. Fuera de alcance. Se mide: `index.ts:330-343` no se modifica. |
| `test/capture.test.ts` roto | Fix con stub mínimo (`test/stubs/electron.ts`). |
| El usuario quiere pushear el PR del data-channel al motor remoto | El usuario lo hace desde su clone de SOLO-MOTOR-DE-VOZ-; este repo no depende de que se mergee para mergear acá. |
| La rama diverge mucho de `agent/navegador-integrado` | Cambios mínimos: solo los archivos listados en §7. git diff acotado. |

## 10. Criterios de éxito

- `pnpm test` pasa (Vitest) — incluyendo el test stub de capture arreglado.
- `pnpm typecheck` pasa.
- `pnpm dev` arranca sin errores con `QH_MOTOR_URL` y `QH_CLAVE_PRODUCTO` apuntando al worker remoto.
- Decir "hola" produce transcripción visible en el orbe.
- Si el PR del worker está mergeado: se escucha la voz Azure GPT. Si no: se ve la respuesta en texto y un log claro en el orbe.
- Las 10 voces OpenAI Realtime pueden elegirse desde el orbe.
- `Ctrl+Shift+F12` sigue frenando todo.
- Ninguna referencia a `gcloud` queda en el código.

## 11. Decisiones diferidas (out of scope)

- **Visión del navegador**: el usuario la va a trabajar después. No se toca en este pase.
- Pasar `SesionTexto` por el motor remoto.
- Firmar el instalador y agregar la clave de producto como variable empacada por defecto.
- Auto-instrumentación de latencia visible en UI.
- Pasar de `marin` por defecto a un selector de "Voz GPT por defecto" configurable.
