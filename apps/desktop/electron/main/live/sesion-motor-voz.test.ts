import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SesionLive } from './sesion-motor-voz';

type Listener = (...args: unknown[]) => void;

class FakeRoom {
  static lastInstance: FakeRoom | null = null;
  listeners: Map<string, Set<Listener>> = new Map();
  state: 'connected' | 'disconnected' = 'disconnected';
  rpc = new Map<string, (d: { payload: string }) => Promise<string>>();
  registradoAntesDeConectar = false;
  registerRpcMethod(metodo: string, handler: (d: { payload: string }) => Promise<string>) {
    if (this.state === 'disconnected') this.registradoAntesDeConectar = true;
    this.rpc.set(metodo, handler);
  }
  localParticipant = {
    setMicrophoneEnabled: vi.fn(async () => {}),
    publishData: vi.fn(),
  };
  async connect(_url: string, _token: string) {
    this.state = 'connected';
    this.emit('connected');
  }
  async disconnect() {
    this.state = 'disconnected';
    this.emit('disconnected');
  }
  on(evt: string, cb: Listener): this {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt)!.add(cb);
    return this;
  }
  emit(evt: string, ...args: unknown[]) {
    this.listeners.get(evt)?.forEach((cb) => cb(...args));
  }
  off(evt: string, cb: Listener): this {
    this.listeners.get(evt)?.delete(cb);
    return this;
  }
}

vi.mock('livekit-client', () => {
  return {
    Room: vi.fn(() => {
      const r = new FakeRoom();
      FakeRoom.lastInstance = r;
      return r;
    }),
    ConnectionState: { Disconnected: 'disconnected', Connected: 'connected' },
  };
});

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
      json: async () => ({ token: 'jwt', url: 'wss://lk', sala: 's', agente: 'a' }),
    });

    const sesion = new SesionLive({
      motorUrl: 'http://motor',
      claveProducto: 'clave',
      usuario: 'sergio',
    });
    await sesion.conectar();

    const pcmBytes = Buffer.from([0, 1, 2, 3]);
    const payloadB64 = pcmBytes.toString('base64');
    const mensaje = {
      tipo: 'audio',
      datos: { pcm: payloadB64, muestra: 1 },
    };

    const onAudio = vi.fn();
    sesion.on('audio', onAudio);

    const room = FakeRoom.lastInstance!;
    const raw = new TextEncoder().encode(JSON.stringify(mensaje));
    room.emit('dataReceived', raw);

    expect(onAudio).toHaveBeenCalledTimes(1);
    const first = onAudio.mock.calls[0];
    expect(first).toBeDefined();
    const buf = first![0] as Buffer;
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
    );

    expect(onTexto).toHaveBeenCalledWith({ texto: 'hola', completo: true });
  });

  it('encolar audio del mic no rompe', async () => {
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
  // Regresion: "rpc fallo | tool=trader_estado_mt5 tipo=RPC_ERROR motivo=Method
  // not supported at destination". El agente le pide herramientas al primer
  // participante de la sala; si es esta sesion y no registro el metodo,
  // LiveKit rechaza TODAS las herramientas con ese mensaje.
  describe('RPC de herramientas', () => {
    const tokenOk = () =>
      fakeFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ token: 'jwt', url: 'wss://lk', sala: 's', agente: 'a' }),
      });

    it('registra quantum.desktop.tool antes de conectar y ejecuta la herramienta', async () => {
      tokenOk();
      const ejecutar = vi.fn(async () => '{"ok":true,"balance":1000}');
      const sesion = new SesionLive({
        motorUrl: 'http://motor',
        claveProducto: 'clave',
        usuario: 'prueba-claude',
        ejecutarHerramienta: ejecutar,
      });
      await sesion.conectar();

      const sala = FakeRoom.lastInstance!;
      expect(sala.registradoAntesDeConectar).toBe(true);
      const handler = sala.rpc.get('quantum.desktop.tool');
      expect(handler).toBeDefined();

      const respuesta = await handler!({
        payload: JSON.stringify({ nombre: 'trader_estado_mt5', args: {}, trace_id: 'TRADER-AB12' }),
      });
      expect(respuesta).toBe('{"ok":true,"balance":1000}');
      expect(ejecutar).toHaveBeenCalledWith('trader_estado_mt5', { _trace_id: 'TRADER-AB12' });
    });

    it('sin ejecutor contesta un error tipado en vez de "Method not supported"', async () => {
      tokenOk();
      const sesion = new SesionLive({ motorUrl: 'http://motor', claveProducto: 'c', usuario: 'u' });
      await sesion.conectar();

      const handler = FakeRoom.lastInstance!.rpc.get('quantum.desktop.tool')!;
      const respuesta = JSON.parse(
        await handler({ payload: JSON.stringify({ nombre: 'trader_estado_mt5', trace_id: 'T-1' }) }),
      );
      expect(respuesta).toMatchObject({
        ok: false,
        tipo: 'ELECTRON_ERROR',
        tool: 'trader_estado_mt5',
        trace_id: 'T-1',
      });
      expect(respuesta.mensaje).toMatch(/SesionLive/);
    });

    it('si el ejecutor tira, devuelve el motivo real tipado', async () => {
      tokenOk();
      const sesion = new SesionLive({
        motorUrl: 'http://motor',
        claveProducto: 'c',
        usuario: 'u',
        ejecutarHerramienta: async () => {
          throw new Error('El servicio Trader no esta disponible.');
        },
      });
      await sesion.conectar();
      const handler = FakeRoom.lastInstance!.rpc.get('quantum.desktop.tool')!;
      const respuesta = JSON.parse(await handler({ payload: '{"nombre":"trader_estado_mt5"}' }));
      expect(respuesta).toMatchObject({ ok: false, tipo: 'ELECTRON_ERROR' });
      expect(respuesta.mensaje).toBe('El servicio Trader no esta disponible.');
    });

    it('payload roto -> VALIDATION_ERROR con el motivo', async () => {
      tokenOk();
      const sesion = new SesionLive({ motorUrl: 'http://motor', claveProducto: 'c', usuario: 'u' });
      await sesion.conectar();
      const handler = FakeRoom.lastInstance!.rpc.get('quantum.desktop.tool')!;
      const respuesta = JSON.parse(await handler({ payload: 'no-es-json' }));
      expect(respuesta.tipo).toBe('VALIDATION_ERROR');
      expect(respuesta.mensaje).toMatch(/invalido/);
    });
  });
});
