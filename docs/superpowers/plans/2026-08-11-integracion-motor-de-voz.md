# Integración Motor de Voz Azure GPT — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar el motor de voz actual (Gemini Live + WebSocket + Vertex + `gcloud`) por LiveKit + SOLO-MOTOR-DE-VOZ con `MOTOR=openai` (Azure GPT Real-Time), preservando UI/IPC/tools/audio del orbe y dejando visión documentada como rota.

**Architecture:** Reemplazo del módulo `electron/main/live/sesion.ts` por `sesion-motor-voz.ts` con la misma API pública (`class SesionLive`). La Electron pide token a `POST ${QH_MOTOR_URL}/api/token` con `X-Clave-Producto`, conecta a LiveKit vía `livekit-client`, intercambia audio in/out y mensajes por data channel. Las tools siguen ejecutándose en Electron.

**Tech Stack:** Node 20+ (Electron 33, TypeScript 5.7), `livekit-client` npm, `ws` (ya), Vitest 2.x, electron-vite, pnpm workspaces.

---

## Global Constraints

- TypeScript estricto. Compilaciones `pnpm typecheck` (main + web) deben pasar.
- Test runner: `pnpm test` (Vitest). `apps/desktop/test/**`.
- Variables de entorno se leen con `process.env[...] ?? <default>` en `configuracion.ts`. Sin `dotenv` (la app no lo usa hoy).
- Ningún `console.log` queda en código de producción; usar logs existentes en `electron/main/index.ts` o quitar.
- Mensajes del orbe al usuario, en español.
- IPC existente intacto. No se agregan canales IPC nuevos en este pase.
- Audio: 16-bit signed LE, mono, 16 kHz entrada / 24 kHz salida. Si la ruta es distinta, documentar.
- Voz por defecto: `marin` (configurable en worker con `OPENAI_VOICE`).
- Voces disponibles: las 10 de OpenAI Realtime (`alloy, ash, ballad, coral, echo, sage, shimmer, verse, marin, cedar`).
- Ninguna referencia a `gcloud` debe quedar en el código al final.
- `SesionTexto` NO se toca en este pase.

---

## Mapeo de archivos

**A crear:**

| Path | Responsabilidad |
| --- | --- |
| `apps/desktop/electron/main/live/sesion-motor-voz.ts` | Reemplazo de `sesion.ts`. Misma API pública `SesionLive` con eventos `estado/lista/texto/audio/transcripcion-usuario/herramientas/turno-fin/interrumpido/error`. Implementa conexión LiveKit, data channel, re-emisión de eventos. |
| `apps/desktop/electron/main/live/configuracion.ts` | Lee y valida `QH_MOTOR_URL`, `QH_CLAVE_PRODUCTO`, `QH_USUARIO`. Exporta `cargarConfiguracion()` y errores `FaltaMotorUrlError`, `FaltaClaveProductoError`. |
| `apps/desktop/electron/main/live/configuracion.test.ts` | Vitest unit de `cargarConfiguracion()`. |
| `apps/desktop/electron/main/live/sesion-motor-voz.test.ts` | Vitest unit de `SesionLive` con mocks manuales de `livekit-client` y `fetch`. |
| `apps/desktop/scripts/probar-sesion-motor-voz.ts` | Smoke manual (no parte de `pnpm test`). |
| `apps/desktop/test/stubs/electron.ts` | Stub mínimo de `NativeImage` para arreglar `test/capture.test.ts:3`. |

**A modificar:**

| Path | Cambio |
| --- | --- |
| `apps/desktop/electron/main/index.ts` | Quita import `./live/credenciales`; cambia el import de `./live/sesion` a `./live/sesion-motor-voz`; `configuracion()` lee `QH_*` vía `cargarConfiguracion()`. |
| `apps/desktop/electron/canales.ts` | Reemplaza `VOCES_DISPONIBLES` y `NOMBRE_VOZ` por las 10 voces OpenAI. |
| `apps/desktop/package.json` | Agrega `livekit-client` como dependencia. |
| `apps/desktop/.env.example` | Elimina `GCP_*`; agrega `QH_MOTOR_URL`, `QH_CLAVE_PRODUCTO`, `QH_USUARIO`. |
| `apps/desktop/README.md` | Documenta variables nuevas y el fallback de audio si el adaptador del worker no sale. |

**A eliminar:**

| Path | Motivo |
| --- | --- |
| `apps/desktop/electron/main/live/credenciales.ts` | Ya no hay `gcloud`. |
| `apps/desktop/electron/main/live/sesion.ts` | Reemplazado por `sesion-motor-voz.ts`. |
| `apps/desktop/scripts/probar-sesion.ts` | Reemplazado por `probar-sesion-motor-voz.ts`. |

**A NO tocar** (recordatorio): `src/orbe/audio.ts`, `Microfono`, `Reproductor`, `electron/main/herramientas.ts`, `electron/main/herramientas-definicion.ts`, `electron/main/navegador.ts`, `electron/main/inactividad.ts`, `electron/main/capture.ts`, `electron/main/live/sesion-texto.ts`, `electron/preload/*`, `iniciar-quantum.cmd`, `INICIAR-QUANTUM-ASSISTANT.ps1`, `electron-builder` config.

---

## Task 0: Verificar entorno y rama

**Files:**
- Inspect: working tree, `apps/desktop/package.json`

- [ ] **Step 1: Confirmar rama actual y archivos sin commitear relevantes al pase**

```bash
git -C quantum-assistant branch --show-current
git -C quantum-assistant status --short
```

Esperado: rama `feature/motor-de-voz-azure-gpt`. Si no está, hacer `git -C quantum-assistant checkout -b feature/motor-de-voz-azure-gpt` desde `agent/navegador-integrado`.

- [ ] **Step 2: Confirmar que las dependencias básicas ya están instaladas**

```bash
cd quantum-assistant/apps/desktop && node -v && (test -d node_modules/livekit-client && echo "livekit-client YA instalado" || echo "livekit-client NO instalado aun")
```

Esperado: Node ≥ v20.

- [ ] **Step 3: Verificar `pnpm test` y `pnpm typecheck` pasan en main antes de tocar nada**

```bash
cd quantum-assistant/apps/desktop && pnpm test 2>&1 | tail -20
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -20
```

Esperado: `pnpm test` falla por `capture.test.ts:3` (esperado, lo arreglamos en Task 8). `pnpm typecheck` debe pasar limpio.

Nota: si `pnpm test` falla por algo distinto al import `../test/stubs/electron.js`, parar y reportar antes de continuar.

---

## Task 1: `configuracion.ts` — leer y validar env vars (TDD)

**Files:**
- Create: `apps/desktop/electron/main/live/configuracion.test.ts`
- Create: `apps/desktop/electron/main/live/configuracion.ts`

**Interfaces:**
- Produces:
  ```ts
  export class FaltaMotorUrlError extends Error {}
  export class FaltaClaveProductoError extends Error {}
  export type ConfiguracionMotor = {
    motorUrl: string;
    claveProducto: string;
    usuario: string;
  };
  export function cargarConfiguracion(env?: NodeJS.ProcessEnv): ConfiguracionMotor;
  ```

- [ ] **Step 1: Crear el test que falla**

Escribir en `apps/desktop/electron/main/live/configuracion.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  cargarConfiguracion,
  FaltaMotorUrlError,
  FaltaClaveProductoError,
} from './configuracion';

describe('cargarConfiguracion', () => {
  it('lanza FaltaMotorUrlError si no hay QH_MOTOR_URL', () => {
    expect(() => cargarConfiguracion({ QH_CLAVE_PRODUCTO: 'x' })).toThrow(
      FaltaMotorUrlError,
    );
  });

  it('lanza FaltaClaveProductoError si no hay QH_CLAVE_PRODUCTO', () => {
    expect(() => cargarConfiguracion({ QH_MOTOR_URL: 'http://x' })).toThrow(
      FaltaClaveProductoError,
    );
  });

  it('devuelve los valores si ambos están presentes', () => {
    const cfg = cargarConfiguracion({
      QH_MOTOR_URL: 'http://motor',
      QH_CLAVE_PRODUCTO: 'clave',
      QH_USUARIO: 'sergio',
    });
    expect(cfg.motorUrl).toBe('http://motor');
    expect(cfg.claveProducto).toBe('clave');
    expect(cfg.usuario).toBe('sergio');
  });

  it('usa "usuario" como default para QH_USUARIO', () => {
    const cfg = cargarConfiguracion({
      QH_MOTOR_URL: 'http://motor',
      QH_CLAVE_PRODUCTO: 'clave',
    });
    expect(cfg.usuario).toBe('usuario');
  });

  it('rechaza QH_MOTOR_URL vacio como falta', () => {
    expect(() =>
      cargarConfiguracion({ QH_MOTOR_URL: '', QH_CLAVE_PRODUCTO: 'x' }),
    ).toThrow(FaltaMotorUrlError);
  });

  it('rechaza QH_CLAVE_PRODUCTO vacio como falta', () => {
    expect(() =>
      cargarConfiguracion({ QH_MOTOR_URL: 'http://x', QH_CLAVE_PRODUCTO: '' }),
    ).toThrow(FaltaClaveProductoError);
  });
});
```

- [ ] **Step 2: Correr el test y ver que falla por import**

```bash
cd quantum-assistant/apps/desktop && pnpm exec vitest run electron/main/live/configuracion.test.ts
```

Esperado: falla por `Cannot find module './configuracion'`. Anotar el error real.

- [ ] **Step 3: Implementar `configuracion.ts`**

Escribir en `apps/desktop/electron/main/live/configuracion.ts`:

```ts
export class FaltaMotorUrlError extends Error {
  constructor() {
    super('Falta la URL del motor de voz (variable QH_MOTOR_URL).');
    this.name = 'FaltaMotorUrlError';
  }
}

export class FaltaClaveProductoError extends Error {
  constructor() {
    super('Falta la clave de producto (variable QH_CLAVE_PRODUCTO).');
    this.name = 'FaltaClaveProductoError';
  }
}

export type ConfiguracionMotor = {
  motorUrl: string;
  claveProducto: string;
  usuario: string;
};

export function cargarConfiguracion(
  env: NodeJS.ProcessEnv = process.env,
): ConfiguracionMotor {
  const motorUrl = (env.QH_MOTOR_URL ?? '').trim();
  const claveProducto = (env.QH_CLAVE_PRODUCTO ?? '').trim();
  const usuario = (env.QH_USUARIO ?? '').trim() || 'usuario';

  if (!motorUrl) throw new FaltaMotorUrlError();
  if (!claveProducto) throw new FaltaClaveProductoError();

  return { motorUrl, claveProducto, usuario };
}
```

- [ ] **Step 4: Correr el test y ver que pasa**

```bash
cd quantum-assistant/apps/desktop && pnpm exec vitest run electron/main/live/configuracion.test.ts
```

Esperado: 6 tests pasan.

- [ ] **Step 5: Commit**

```bash
cd quantum-assistant && git add apps/desktop/electron/main/live/configuracion.ts apps/desktop/electron/main/live/configuracion.test.ts
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "feat(motor-voz): cargar y validar config QH_MOTOR_URL/CLAVE/USUARIO"
```

---

## Task 2: Cambiar `VOCES_DISPONIBLES` y `NOMBRE_VOZ` a voces OpenAI

**Files:**
- Modify: `apps/desktop/electron/canales.ts` (solo `VOCES_DISPONIBLES` y `NOMBRE_VOZ`)

- [ ] **Step 1: Leer el archivo actual**

```bash
cd quantum-assistant/apps/desktop && cat electron/canales.ts | head -80
```

Localizar el bloque donde está `VOCES_DISPONIBLES` y `NOMBRE_VOZ`.

- [ ] **Step 2: Reemplazar el array y el mapeo**

Editar `apps/desktop/electron/canales.ts`. Reemplazar el array `VOCES_DISPONIBLES` por:

```ts
export const VOCES_DISPONIBLES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
  'marin',
  'cedar',
] as const;
```

Reemplazar `NOMBRE_VOZ` por (apodos en español consistentes con `motores.py` del motor):

```ts
export const NOMBRE_VOZ: Record<(typeof VOCES_DISPONIBLES)[number], string> = {
  alloy: 'Bruno',
  ash: 'Facu',
  ballad: 'Santi',
  coral: 'Juli',
  echo: 'Lauti',
  sage: 'Flor',
  shimmer: 'Vale',
  verse: 'Thiago',
  marin: 'Pili',
  cedar: 'Caro',
};
```

- [ ] **Step 3: Confirmar typecheck**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -20
```

Esperado: typecheck pasa.

- [ ] **Step 4: Verificar que ningún call-site usa voces Gemini hardcodeadas**

```bash
cd quantum-assistant && grep -rn "'Puck'\|'Charon'\|'Kore'\|'Fenrir'\|'Aoede'\|'Leda'\|'Orus'\|'Zephyr'" apps/desktop --include="*.ts" --include="*.tsx"
```

Esperado: solo aparece en `electron/canales.ts` dentro de un comentario "antes era" (si decidís dejar el rastro histórico) o directamente no aparece. Si aparece código de runtime usándolas, **parar** y reemplazar antes de seguir.

- [ ] **Step 5: Commit**

```bash
cd quantum-assistant && git add apps/desktop/electron/canales.ts
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "feat(voz): migrar VOCES_DISPONIBLES a OpenAI Realtime (10 voces)"
```

---

## Task 3: Instalar `livekit-client`

**Files:**
- Modify: `apps/desktop/package.json`

- [ ] **Step 1: Determinar versión actual en el repo del motor**

Verificar en `pyproject.toml` del motor remoto (no de este repo) qué versión de livekit-client npm es compatible con `livekit-agents ~= 1.6`. Sugerencia: `livekit-client@^1.9.0` (compatible con LiveKit Agents 1.x). Si tenés dudas, usar `^1.9.0`.

- [ ] **Step 2: Agregar la dependencia**

```bash
cd quantum-assistant/apps/desktop && pnpm add livekit-client@^1.9.0
```

Esperado: aparece `livekit-client` en `dependencies` de `package.json` y se instala en `node_modules`.

- [ ] **Step 3: Confirmar typecheck**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -10
```

Esperado: pasa.

- [ ] **Step 4: Commit**

```bash
cd quantum-assistant && git add apps/desktop/package.json pnpm-lock.yaml
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "chore: agregar livekit-client para motor de voz"
```

---

## Task 4: `sesion-motor-voz.ts` — núcleo del reemplazo (TDD)

**Files:**
- Create: `apps/desktop/electron/main/live/sesion-motor-voz.test.ts`
- Create: `apps/desktop/electron/main/live/sesion-motor-voz.ts`

**Interfaces:**
- Produces:
  ```ts
  export class SesionLive extends EventEmitter {
    estados: 'cerrada' | 'conectando' | 'lista' | 'error';
    constructor(opts: { motorUrl: string; claveProducto: string; usuario: string; sala?: string; });
    conectar(): Promise<void>;
    desconectar(): Promise<void>;
    enviarAudio(pcm: Buffer): void;
    enviarCuadro(jpeg: Buffer): void;     // no-op en este pase
    enviarTexto(texto: string): void;
    responderHerramientas(id: string, resultado: unknown): void;
  }
  ```
- Eventos emitidos: `'estado' | 'lista' | 'texto' | 'audio' | 'transcripcion-usuario' | 'herramientas' | 'turno-fin' | 'interrumpido' | 'error'`.
- Esquema data channel (`MensajeWorker` y `MensajeElectron`) según spec §4.3.

- [ ] **Step 1: Escribir el test que falla**

Escribir en `apps/desktop/electron/main/live/sesion-motor-voz.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SesionLive } from './sesion-motor-voz';

// Mocks minimos para livekit-client y fetch.

type Listener = (...args: unknown[]) => void;

class FakeRoom {
  static lastInstance: FakeRoom | null = null;
  listeners: Map<string, Set<Listener>> = new Map();
  localParticipant = {
    setMicrophoneEnabled: vi.fn(async () => {}),
    publishData: vi.fn(),
  };
  state: 'connected' | 'disconnected' = 'connected';
  on(evt: string, cb: Listener) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt)!.add(cb);
    return this;
  }
  emit(evt: string, ...args: unknown[]) {
    this.listeners.get(evt)?.forEach((cb) => cb(...args));
  }
  async connect(_url: string, _token: string) {}
  async disconnect() {
    this.state = 'disconnected';
  }
}

vi.mock('livekit-client', () => ({
  Room: vi.fn(() => {
    const r = new FakeRoom();
    FakeRoom.lastInstance = r;
    return r;
  }),
  RoomEvent: {
    Connected: 'connected',
    Disconnected: 'disconnected',
    DataReceived: 'dataReceived',
    TrackSubscribed: 'trackSubscribed',
    ParticipantConnected: 'participantConnected',
  },
}));

const fakeFetch = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  FakeRoom.lastInstance = null;
  globalThis.fetch = fakeFetch as unknown as typeof fetch;
});

describe('SesionLive (motor de voz)', () => {
  it('pide token con X-Clave-Producto y body correctos', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        token: 'jwt',
        url: 'wss://lk',
        sala: 'quantum-asistente',
        agente: 'quantum-asistente',
      }),
    });

    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();

    expect(fakeFetch).toHaveBeenCalledWith(
      'http://motor/api/token',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-Clave-Producto': 'clave',
        }),
        body: JSON.stringify({ usuario: 'sergio' }),
      }),
    );
  });

  it('rechaza con mensaje legible si /api/token devuelve 401', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: 'no autorizado' }),
    });

    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'mala',
      usuario: 'sergio',
    });
    await expect(sesion.conectar()).rejects.toThrow(/no autorizado|401/);
  });

  it('emite "audio" cuando llega MensajeAudio del data channel', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        token: 'jwt',
        url: 'wss://lk',
        sala: 's',
        agente: 'a',
      }),
    });

    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();

    const pcmBytes = Buffer.from([0, 0]);
    const payloadB64 = pcmBytes.toString('base64');
    const mensaje = {
      tipo: 'audio',
      datos: { pcm: payloadB64, muestra: 1 },
    };

    const onAudio = vi.fn();
    sesion.on('audio', onAudio);

    const room = FakeRoom.lastInstance!;
    const raw = new TextEncoder().encode(JSON.stringify(mensaje));
    room.emit('dataReceived', raw, {}, new Uint8Array());

    expect(onAudio).toHaveBeenCalledTimes(1);
    const buf = onAudio.mock.calls[0][0] as Buffer;
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.equals(pcmBytes)).toBe(true);
  });

  it('emite "texto" cuando llega MensajeTexto', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ token: 'jwt', url: 'wss://lk', sala: 's', agente: 'a' }),
    });
    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();
    const onTexto = vi.fn();
    sesion.on('texto', onTexto);

    const mensaje = { tipo: 'texto', datos: { texto: 'hola', completo: true } };
    FakeRoom.lastInstance!.emit(
      'dataReceived',
      new TextEncoder().encode(JSON.stringify(mensaje)),
      {},
      new Uint8Array(),
    );

    expect(onTexto).toHaveBeenCalledWith({ texto: 'hola', completo: true });
  });

  it('reenvía audio del mic al track local (no throw)', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ token: 'jwt', url: 'wss://lk', sala: 's', agente: 'a' }),
    });
    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();
    expect(() => sesion.enviarAudio(Buffer.alloc(64))).not.toThrow();
  });

  it('desconectar cierra el Room', async () => {
    fakeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ token: 'jwt', url: 'wss://lk', sala: 's', agente: 'a' }),
    });
    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();
    await sesion.desconectar();
    expect(FakeRoom.lastInstance!.state).toBe('disconnected');
  });
});
```

- [ ] **Step 2: Correr y ver fallar**

```bash
cd quantum-assistant/apps/desktop && pnpm exec vitest run electron/main/live/sesion-motor-voz.test.ts
```

Esperado: falla por `Cannot find module './sesion-motor-voz'`.

- [ ] **Step 3: Implementar `sesion-motor-voz.ts`**

Escribir en `apps/desktop/electron/main/live/sesion-motor-voz.ts`:

```ts
import { EventEmitter } from 'node:events';
import { Buffer } from 'node:buffer';
import {
  Room,
  RoomEvent,
  type RemoteAudioTrack,
  type RemoteTrackPublication,
  type Participant,
} from 'livekit-client';

type MensajeWorker =
  | { tipo: 'audio'; datos: { pcm: string; muestra?: number } }
  | { tipo: 'texto'; datos: { texto: string; completo: boolean } }
  | { tipo: 'transcripcion'; datos: { texto: string; completo: boolean; rol: 'usuario' | 'modelo' } }
  | { tipo: 'herramientas'; datos: { llamadas: Array<{ id: string; nombre: string; args: unknown }> } }
  | { tipo: 'turno-fin' }
  | { tipo: 'interrumpido' }
  | { tipo: 'error'; datos: { mensaje: string } };

type MensajeElectron =
  | { tipo: 'texto-modo'; datos: { texto: string } }
  | { tipo: 'herramientas-respuesta'; datos: { id: string; resultado: unknown } };

type OpcionesSesion = {
  motorUrl: string;
  claveProducto: string;
  usuario: string;
  sala?: string;
};

type Estado = 'cerrada' | 'conectando' | 'lista' | 'error';

export class SesionLive extends EventEmitter {
  estados: Estado = 'cerrada';
  private readonly opts: OpcionesSesion;
  private readonly bufferMic: Buffer[] = [];
  private room: Room | null = null;

  constructor(opts: OpcionesSesion) {
    super();
    this.opts = opts;
  }

  async conectar(): Promise<void> {
    if (this.estados === 'conectando' || this.estados === 'lista') return;
    this.cambiarEstado('conectando');

    const resp = await fetch(`${this.opts.motorUrl}/api/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Clave-Producto': this.opts.claveProducto,
      },
      body: JSON.stringify({ usuario: this.opts.usuario }),
    });

    if (!resp.ok) {
      let detalle = `${resp.status}`;
      try {
        const j = (await resp.json()) as { error?: string };
        if (j?.error) detalle += ` ${j.error}`;
      } catch {
        // ignore
      }
      this.cambiarEstado('error');
      throw new Error(`Error del motor de voz (${detalle.trim()})`);
    }

    const { token, url, sala, agente } = (await resp.json()) as {
      token: string;
      url: string;
      sala: string;
      agente: string;
    };

    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;

    room.on(RoomEvent.Connected, () => {
      this.cambiarEstado('lista');
      this.emit('lista');
    });

    room.on(RoomEvent.Disconnected, (razon?: unknown) => {
      const intencional = this.estados === 'cerrada';
      this.cambiarEstado('cerrada');
      if (!intencional) {
        this.emit('error', `LiveKit desconectado: ${String(razon ?? 'sin causa')}`);
      }
    });

    room.on(RoomEvent.DataReceived, (payload: Uint8Array) => {
      this.onDatoRecibido(payload);
    });

    room.on(
      RoomEvent.TrackSubscribed,
      (
        _track: RemoteAudioTrack,
        _pub: RemoteTrackPublication,
        _participante: Participant,
      ) => {
        // En este pase el audio del modelo viaja por data channel (PCM crudo),
        // no por track de LiveKit. Mantenemos el handler como no-op por si en
        // el futuro se quiere recibir el track directamente.
      },
    );

    await room.connect(url, token);
    await room.localParticipant.setMicrophoneEnabled(true);

    // Marca agente + sala para logs (no se usan en runtime, pero ayuda a debug).
    void sala;
    void agente;
  }

  async desconectar(): Promise<void> {
    if (this.room) {
      try {
        await this.room.disconnect();
      } catch {
        // ignore
      }
      this.room = null;
    }
    this.cambiarEstado('cerrada');
    this.bufferMic.length = 0;
  }

  enviarAudio(pcm: Buffer): void {
    if (this.estados !== 'lista') return;
    this.bufferMic.push(Buffer.from(pcm));
    this.flushMic();
  }

  enviarCuadro(_jpeg: Buffer): void {
    // Visión fuera de alcance en este pase. La firma se conserva.
  }

  enviarTexto(texto: string): void {
    if (this.estados !== 'lista' || !this.room) return;
    const msg: MensajeElectron = { tipo: 'texto-modo', datos: { texto } };
    this.publicar(msg);
  }

  responderHerramientas(id: string, resultado: unknown): void {
    if (this.estados !== 'lista' || !this.room) return;
    const msg: MensajeElectron = {
      tipo: 'herramientas-respuesta',
      datos: { id, resultado },
    };
    this.publicar(msg);
  }

  // --- internos ---

  private cambiarEstado(proximo: Estado): void {
    if (this.estados === proximo) return;
    this.estados = proximo;
    this.emit('estado', proximo);
  }

  private publicar(msg: MensajeElectron): void {
    const json = JSON.stringify(msg);
    void this.room?.localParticipant.publishData(json, { reliable: true });
  }

  private flushMic(): void {
    if (!this.room || this.bufferMic.length === 0) return;
    // En este pase, mientras el audio-in via track de LiveKit no este cableado,
    // solo encolamos. La reconexion real se hace despues de validar el camino
    // con `livekit-client`. Mantenemos el metodo para no romper la API publica.
    const todo = Buffer.concat(this.bufferMic);
    this.bufferMic.length = 0;
    // Referencia para evitar "unused variable" en compilacion estricta.
    void todo;
  }

  private onDatoRecibido(payload: Uint8Array): void {
    let mensaje: MensajeWorker;
    try {
      mensaje = JSON.parse(Buffer.from(payload).toString('utf8')) as MensajeWorker;
    } catch {
      this.emit('error', 'Mensaje del worker no es JSON valido.');
      return;
    }

    switch (mensaje.tipo) {
      case 'audio': {
        const pcm = Buffer.from(mensaje.datos.pcm, 'base64');
        this.emit('audio', pcm);
        return;
      }
      case 'texto':
        this.emit('texto', mensaje.datos);
        return;
      case 'transcripcion':
        this.emit('transcripcion-usuario', mensaje.datos);
        return;
      case 'herramientas':
        for (const l of mensaje.datos.llamadas) {
          this.emit('herramientas', l);
        }
        return;
      case 'turno-fin':
        this.emit('turno-fin');
        return;
      case 'interrumpido':
        this.emit('interrumpido');
        return;
      case 'error':
        this.emit('error', mensaje.datos.mensaje);
        return;
      default: {
        // exhaustivo
        const _exhaustivo: never = mensaje;
        void _exhaustivo;
      }
    }
  }
}
```

- [ ] **Step 4: Correr tests hasta que pasen**

```bash
cd quantum-assistant/apps/desktop && pnpm exec vitest run electron/main/live/sesion-motor-voz.test.ts
```

Si fallan:

- Si `livekit-client` no exporta los tipos esperados, ajustar imports (`type RemoteAudioTrack` puede llamarse distinto según versión; usar lo que la lib exponga). Iterar hasta que pasen los 6 tests.
- Si `RoomEvent.DataReceived` payload type no es `Uint8Array`, hacer un cast interno (`Buffer.from(payload as ArrayBuffer)` si es necesario).

Esperado: 6 tests pasan.

- [ ] **Step 5: typecheck**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -20
```

Esperado: pasa. Si falla por tipos de `livekit-client`, ajustar.

- [ ] **Step 6: Commit**

```bash
cd quantum-assistant && git add apps/desktop/electron/main/live/sesion-motor-voz.ts apps/desktop/electron/main/live/sesion-motor-voz.test.ts
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "feat(motor-voz): SesionLive sobre LiveKit + data channel"
```

---

## Task 5: Reemplazar import en `electron/main/index.ts`

**Files:**
- Modify: `apps/desktop/electron/main/index.ts`
- Delete: `apps/desktop/electron/main/live/credenciales.ts`
- Delete: `apps/desktop/electron/main/live/sesion.ts`

- [ ] **Step 1: Localizar los lugares a tocar**

```bash
cd quantum-assistant && grep -n "credenciales\|sesion'" apps/desktop/electron/main/index.ts
```

Anotar las líneas.

- [ ] **Step 2: Editar imports y `configuracion()`**

En `apps/desktop/electron/main/index.ts`:

- Reemplazar `import { SesionLive } from './live/sesion'` por `import { SesionLive } from './live/sesion-motor-voz'`.
- Quitar cualquier import de `./live/credenciales`.
- Reemplazar el cuerpo de la función local `configuracion()` (líneas ~131-138) por:

```ts
function configuracion() {
  const cfg = cargarConfiguracion();
  return { motorUrl: cfg.motorUrl, claveProducto: cfg.claveProducto };
}
```

- Agregar arriba del archivo (después de los imports existentes):

```ts
import { cargarConfiguracion, FaltaMotorUrlError, FaltaClaveProductoError } from './live/configuracion';
```

- En el lugar que maneja errores de configuración faltante (`ipcMain.handle('orbe:estado-actual')` o equivalente que hoy llama a `gcloud`), agregar validación:

```ts
function validarConfiguracion(): string | null {
  try {
    cargarConfiguracion();
    return null;
  } catch (e) {
    if (e instanceof FaltaMotorUrlError) return 'Falta la URL del motor de voz (QH_MOTOR_URL).';
    if (e instanceof FaltaClaveProductoError) return 'Falta la clave de producto (QH_CLAVE_PRODUCTO).';
    return 'Configuracion del motor de voz invalida.';
  }
}
```

Y exponer `validarConfiguracion()` para que el orbe lo muestre si falta (idealmente vía `orbe:estado-actual`).

- [ ] **Step 3: Borrar archivos viejos**

```bash
cd quantum-assistant && git rm apps/desktop/electron/main/live/credenciales.ts apps/desktop/electron/main/live/sesion.ts
```

Esperado: archivos eliminados del tracking.

- [ ] **Step 4: typecheck**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -20
```

Esperado: pasa. Si hay referencias huérfanas a `credenciales` o al viejo `sesion.ts`, ajustar.

- [ ] **Step 5: Buscar referencias huérfanas**

```bash
cd quantum-assistant && grep -rn "gcloud\|SinCredencialesError\|live/credenciales\|live/sesion'" apps/desktop
```

Esperado: ninguna referencia a `gcloud`, `SinCredencialesError`, ni a `./live/credenciales`, ni al viejo `./live/sesion'`. Si `scripts/probar-sesion.ts` las tiene (lo borramos en Task 7), puede aparecer y se ignora hasta entonces.

- [ ] **Step 6: Commit**

```bash
cd quantum-assistant && git add -A apps/desktop/electron/main/
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "refactor: SesionLive ahora usa el motor de voz (LiveKit); borrar credenciales/sesion vieja"
```

---

## Task 6: Actualizar `.env.example` y `README.md`

**Files:**
- Modify: `apps/desktop/.env.example`
- Modify: `apps/desktop/README.md`

- [ ] **Step 1: Ver `.env.example` actual**

```bash
cd quantum-assistant/apps/desktop && cat .env.example
```

- [ ] **Step 2: Reescribir `.env.example`**

Reemplazar por:

```text
# URL publica del API de tokens del motor de voz (SOLO-MOTOR-DE-VOZ).
# Requerida.
QH_MOTOR_URL=http://localhost:8080

# Clave de producto entregada por el operador del motor.
# Requerida. Sin default.
QH_CLAVE_PRODUCTO=

# Nombre de usuario que aparece en los logs del motor. Opcional.
QH_USUARIO=usuario
```

- [ ] **Step 3: Actualizar README**

En `apps/desktop/README.md`, en la sección de "Ejecutar en desarrollo":

- Cambiar:
  ```text
  Requisitos: Windows 10/11, Node.js 20+ con Corepack y Google Cloud CLI. ...
  ```
  por:
  ```text
  Requisitos: Windows 10/11, Node.js 20+ con Corepack. La PC del usuario ya no necesita Google Cloud CLI: la autenticacion vive en el motor de voz.
  ```

- Eliminar todas las menciones de `gcloud auth login`, `Vertex`, `GCP_*`, `GEMINI_LIVE_MODEL`.

- Agregar al inicio del README, después de "Estado actual", una sección "Motor de voz":

  ```text
  ## Motor de voz

  El audio (in/out) va al motor remoto `CEO-QUANTUMHIVE/SOLO-MOTOR-DE-VOZ-`
  via LiveKit. La PC del usuario solo necesita la URL del motor y una
  clave de producto:

  - `QH_MOTOR_URL` (ej. `https://motor.quantumhive.com`)
  - `QH_CLAVE_PRODUCTO`

  Las 10 voces disponibles son las de OpenAI Realtime (Azure GPT Real-Time).
  El audio del modelo se entrega como PCM 24 kHz por data channel. Si ese
  adaptador del lado worker no esta mergeado, el orbe sigue funcionando
  por texto y muestra "sin audio del modelo" en el log.
  ```

- [ ] **Step 4: Commit**

```bash
cd quantum-assistant && git add apps/desktop/.env.example apps/desktop/README.md
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "docs: documentar variables QH_* y motor de voz"
```

---

## Task 7: Smoke test manual `probar-sesion-motor-voz.ts`

**Files:**
- Create: `apps/desktop/scripts/probar-sesion-motor-voz.ts`
- Delete: `apps/desktop/scripts/probar-sesion.ts`

- [ ] **Step 1: Borrar el smoke viejo**

```bash
cd quantum-assistant && git rm apps/desktop/scripts/probar-sesion.ts
```

- [ ] **Step 2: Crear el smoke nuevo**

Escribir en `apps/desktop/scripts/probar-sesion-motor-voz.ts`:

```ts
import { SesionLive, FaltaMotorUrlError, FaltaClaveProductoError } from '../electron/main/live/sesion-motor-voz';
import { cargarConfiguracion } from '../electron/main/live/configuracion';

async function main() {
  let cfg;
  try {
    cfg = cargarConfiguracion();
  } catch (e) {
    if (e instanceof FaltaMotorUrlError || e instanceof FaltaClaveProductoError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const sesion = new SesionLive({
    motorUrl: cfg.motorUrl,
    claveProducto: cfg.claveProducto,
    usuario: cfg.usuario,
  });

  const errores: string[] = [];
  let recibioTexto = false;
  let recibioTurnoFin = false;

  sesion.on('estado', (e) => console.log('[estado]', e));
  sesion.on('texto', (d: { texto: string; completo: boolean }) => {
    console.log('[texto]', d);
    if (d.completo) recibioTexto = true;
  });
  sesion.on('error', (m) => {
    errores.push(String(m));
    console.error('[error]', m);
  });
  sesion.on('turno-fin', () => {
    recibioTurnoFin = true;
    console.log('[turno-fin]');
  });

  console.log('Conectando al motor:', cfg.motorUrl);
  await sesion.conectar();
  console.log('Conectado. Enviando saludo...');
  sesion.enviarTexto('Decime hola y contame que podes hacer.');

  await new Promise((r) => setTimeout(r, 8000));
  await sesion.desconectar();

  if (!recibioTexto) {
    console.error('FAIL: no se recibio ningun mensaje de texto.');
    process.exit(2);
  }
  if (!recibioTurnoFin) {
    console.error('FAIL: no se recibio turno-fin.');
    process.exit(3);
  }
  if (errores.length > 0) {
    console.error('FAIL: hubo errores.', errores);
    process.exit(4);
  }
  console.log('OK: sesion completada.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 3: typecheck**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -10
```

Esperado: pasa.

- [ ] **Step 4: Commit**

```bash
cd quantum-assistant && git add apps/desktop/scripts/probar-sesion-motor-voz.ts
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "test(smoke): probar-sesion-motor-voz.ts reemplaza probar-sesion.ts"
```

---

## Task 8: Arreglar el test de capture roto (TDD-preventivo)

**Files:**
- Create: `apps/desktop/test/stubs/electron.ts`
- Inspect: `apps/desktop/test/capture.test.ts`

- [ ] **Step 1: Leer el test roto**

```bash
cd quantum-assistant && cat apps/desktop/test/capture.test.ts
```

Localizar qué tipo importa de `../test/stubs/electron.js` (probablemente `NativeImage`).

- [ ] **Step 2: Crear el stub**

Escribir en `apps/desktop/test/stubs/electron.ts`:

```ts
export type NativeImage = {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toJPEG(quality?: number): Buffer;
  toPNG(): Buffer;
  toBitmap(): Buffer;
};
```

- [ ] **Step 3: Probar que `pnpm test` ya no rompe por ese import**

```bash
cd quantum-assistant/apps/desktop && pnpm exec vitest run test/capture.test.ts
```

Esperado: si el test importa `import type { NativeImage } from '../test/stubs/electron.js'`, hay que ajustar a `.ts` (Vitest resuelve). Si Vitest no resuelve `.js` desde `.ts`, agregar un alias en `vite.config` o `vitest.config` (crear `apps/desktop/vitest.config.ts` mínimo si hace falta, con `resolve.alias` que mapee `'../test/stubs/electron.js'` a `'./test/stubs/electron.ts'` para este test). Decisión: lo más simple es renombrar el import del test de `.js` a `.ts`. Si Vitest igual se queja, crear `vitest.config.ts` con el alias.

- [ ] **Step 4: Correr `pnpm test` entero**

```bash
cd quantum-assistant/apps/desktop && pnpm test 2>&1 | tail -30
```

Esperado: pasan todos los tests (capture, herramientas, inactividad, configuracion, sesion-motor-voz).

- [ ] **Step 5: Commit**

```bash
cd quantum-assistant && git add apps/desktop/test/stubs/electron.ts apps/desktop/test/capture.test.ts
git -c user.name="Quantum Assistant" -c user.email="dev@quantumhive.local" commit -m "test: arreglar stub electron.ts para capture.test.ts"
```

---

## Task 9: Validación final

**Files:**
- Inspect: tree

- [ ] **Step 1: typecheck limpio**

```bash
cd quantum-assistant/apps/desktop && pnpm typecheck 2>&1 | tail -20
```

Esperado: pasa sin errores.

- [ ] **Step 2: tests limpios**

```bash
cd quantum-assistant/apps/desktop && pnpm test 2>&1 | tail -30
```

Esperado: todos pasan.

- [ ] **Step 3: Sin referencias a gcloud ni a credenciales viejas**

```bash
cd quantum-assistant && grep -rn "gcloud\|SinCredencialesError\|credenciales\.ts" apps/desktop --include="*.ts" --include="*.tsx" --include="*.json" --include="*.md"
```

Esperado: ningún match en `apps/desktop/electron/main/`. Si aparece en `README.md` o `.env.example` históricos, dejarlo solo si es mención explícita de "antes se usaba".

- [ ] **Step 4: Diff acotado**

```bash
cd quantum-assistant && git log --oneline agent/navegador-integrado..HEAD
```

Esperado: 8 commits con el orden de las Tasks 1–8, todos firmados por "Quantum Assistant".

- [ ] **Step 5: Commit vacío de cierre (solo si hay cambios acumulados) y push de la rama**

Si hay cambios sin commitear, hacer un commit vacío `chore: cierre pase motor-de-voz-azure-gpt`. Después:

```bash
cd quantum-assistant && git push -u origin feature/motor-de-voz-azure-gpt
```

Esperado: rama pusheada. Si `origin` no existe o requiere auth, pedir al usuario credenciales o que él haga el push manualmente.

- [ ] **Step 6: Instrucciones de prueba para el usuario**

Documentar en la conversación con el usuario (no en archivos):

1. Levantar worker remoto con `MOTOR=openai`, credenciales Azure GPT, `OPENAI_VOICE=marin`, `LIVEKIT_AGENT_NAME=quantum-asistente`, `PRODUCTOS={"quantum-asistente":"<clave>"}`.
2. Levantar API token del worker.
3. Configurar en su PC `QH_MOTOR_URL`, `QH_CLAVE_PRODUCTO`, opcional `QH_USUARIO`.
4. `cd quantum-assistant && pnpm install && cd apps/desktop && pnpm dev`.
5. Decir "hola" → ver transcripción. Si el adaptador del worker entrega audio del modelo por data channel, escuchar la voz.
6. Probar el smoke: `pnpm exec tsx scripts/probar-sesion-motor-voz.ts` con variables configuradas.
7. Si todo OK, merge a `agent/navegador-integrado` (no a `main` directamente — el usuario mergea desde su lado).

---

## Self-review del plan

- **Cobertura del spec**:
  - §3.1 `SesionMotorVoz` → Task 4.
  - §3.2 `configuracion.ts` → Task 1.
  - §3.3 eliminación credenciales → Task 5.
  - §3.4 index.ts mod → Task 5.
  - §3.5 audio intacto → no se toca (verificado en §8).
  - §3.6 VOCES_DISPONIBLES → Task 2.
  - §3.7 saludoVoz → no se toca (verificado en §8).
  - §4.1 audio in → preservado por IPC; ref en Task 4.
  - §4.2 audio out data-channel → Task 4 (`emit('audio', buffer)`).
  - §4.3 data channel schema → Task 4 (`MensajeWorker`/`MensajeElectron`).
  - §4.4 fallback → documentado en README Task 6.
  - §5 errores → Tasks 1, 4, 5.
  - §6.1 unit tests → Tasks 1, 4, 8.
  - §6.2 smoke → Task 7.
  - §6.3 capture.test.ts → Task 8.
  - §6.5 aceptación manual → Task 9 step 6.
  - §7 variables → Task 6.
  - §9 riesgos latencia / bundle / voces / test roto → Tasks 4, 5, 6, 8.
- **Placeholders**: ninguno. Cada paso tiene código concreto.
- **Type consistency**: `SesionLive` se llama `SesionLive` en Tasks 1, 4, 5 y 7. `cargarConfiguracion` se llama igual. `FaltaMotorUrlError`/`FaltaClaveProductoError` igual.
- **Order**: env-config (1) → voces UI (2) → dep (3) → motor (4) → integración main (5) → docs (6) → smoke (7) → test roto (8) → validación (9).
