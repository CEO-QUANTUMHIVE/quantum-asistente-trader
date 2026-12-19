import { describe, expect, it, vi } from 'vitest';
import { RoomEvent } from 'livekit-client';
import { SesionRemota } from '../src/orbe/sesion-remota.js';

class SalaFalsa {
  state = 'disconnected';
  remoteParticipants = new Map<string, { identity: string }>();
  localParticipant = {
    identity: 'desktop',
    performRpc: vi.fn(async () => '{"ok":true}'),
    setMicrophoneEnabled: vi.fn(),
    setScreenShareEnabled: vi.fn(),
    sendText: vi.fn(),
  };
  private handlers = new Map<string, Set<(...args: never[]) => void>>();
  registerRpcMethod = vi.fn();
  connect = vi.fn(async () => { this.state = 'connected'; });
  disconnect = vi.fn(async () => { this.state = 'disconnected'; });

  on(evento: string, handler: (...args: never[]) => void): this {
    const handlers = this.handlers.get(evento) ?? new Set();
    handlers.add(handler);
    this.handlers.set(evento, handlers);
    return this;
  }

  off(evento: string, handler: (...args: never[]) => void): this {
    this.handlers.get(evento)?.delete(handler);
    return this;
  }

  emitir(evento: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(evento) ?? []) handler(...args as never[]);
  }
}

function eventos() {
  return {
    estado: vi.fn(),
    transcripcion: vi.fn(),
    hablando: vi.fn(),
    error: vi.fn(),
    herramienta: vi.fn(async () => ''),
    modoAprendizaje: vi.fn(),
  };
}

describe('SesionRemota Modo Aprendizaje', () => {
  it('espera al agente y le manda el modo por RPC', async () => {
    const sala = new SalaFalsa();
    const sesion = new SesionRemota(
      eventos(),
      async () => ({ token: 'token', url: 'wss://voz.test' }),
      () => sala as never,
    );

    const activacion = sesion.modoAprendizaje(true);
    await vi.waitFor(() => expect(sala.connect).toHaveBeenCalledOnce());
    const agente = { identity: 'agente-trader' };
    sala.remoteParticipants.set(agente.identity, agente);
    sala.emitir(RoomEvent.ParticipantConnected, agente);
    await activacion;

    expect(sala.localParticipant.performRpc).toHaveBeenCalledWith({
      destinationIdentity: 'agente-trader',
      method: 'quantum.agente.modo',
      payload: '{"modo_aprendizaje":true}',
      responseTimeout: 10_000,
    });
  });

  it('reenvia el modo cuando la sala se reconecta', async () => {
    const sala = new SalaFalsa();
    const agente = { identity: 'agente-trader' };
    sala.remoteParticipants.set(agente.identity, agente);
    const sesion = new SesionRemota(
      eventos(),
      async () => ({ token: 'token', url: 'wss://voz.test' }),
      () => sala as never,
    );
    await sesion.modoAprendizaje(true);
    sala.localParticipant.performRpc.mockClear();

    sala.emitir(RoomEvent.Reconnected);

    await vi.waitFor(() => expect(sala.localParticipant.performRpc).toHaveBeenCalledOnce());
    expect(sala.localParticipant.performRpc).toHaveBeenCalledWith(
      expect.objectContaining({ payload: '{"modo_aprendizaje":true}' }),
    );
  });
});

describe('SesionRemota aviso de cierre', () => {
  const cierre = {
    positionId: '604420439',
    simbolo: 'US30.cash',
    lado: 'venta' as const,
    volumen: 1,
    profit: -16.6,
    cerradaEn: '2026-12-10T16:46:03',
  };

  it('sin conversación abierta no abre una sólo para preguntar', async () => {
    const sala = new SalaFalsa();
    const sesion = new SesionRemota(eventos(), async () => ({ token: 't', url: 'wss://voz.test' }), () => sala as never);

    expect(await sesion.avisarCierre([cierre])).toBe(false);
    expect(sala.connect).not.toHaveBeenCalled();
    expect(sala.localParticipant.performRpc).not.toHaveBeenCalled();
  });

  it('con la sala abierta le manda los cierres al agente por RPC', async () => {
    const sala = new SalaFalsa();
    const agente = { identity: 'agente-trader', attributes: { 'lk.agent.state': 'listening' } };
    sala.remoteParticipants.set(agente.identity, agente);
    const sesion = new SesionRemota(eventos(), async () => ({ token: 't', url: 'wss://voz.test' }), () => sala as never);
    await sesion.enviarTexto('hola');

    expect(await sesion.avisarCierre([cierre])).toBe(true);
    expect(sala.localParticipant.performRpc).toHaveBeenCalledWith({
      destinationIdentity: 'agente-trader',
      method: 'quantum.agente.cierre',
      payload: JSON.stringify({ cierres: [cierre] }),
      responseTimeout: 10_000,
    });
  });
});

describe('SesionRemota primer mensaje', () => {
  it('no lo manda hasta que el agente puede escucharlo', async () => {
    const sala = new SalaFalsa();
    const sesion = new SesionRemota(
      eventos(),
      async () => ({ token: 'token', url: 'wss://voz.test' }),
      () => sala as never,
    );
    const envio = sesion.enviarTexto('hola');
    await vi.waitFor(() => expect(sala.connect).toHaveBeenCalledOnce());
    const agente = { identity: 'agente-trader', attributes: { 'lk.agent.state': 'initializing' } };
    sala.remoteParticipants.set(agente.identity, agente);
    sala.emitir(RoomEvent.ParticipantConnected, agente);
    await new Promise((r) => setTimeout(r, 0));
    expect(sala.localParticipant.sendText).not.toHaveBeenCalled();

    agente.attributes['lk.agent.state'] = 'listening';
    sala.emitir(RoomEvent.ParticipantAttributesChanged, {}, agente);
    await envio;
    expect(sala.localParticipant.sendText).toHaveBeenCalledWith('hola', { topic: 'lk.chat' });
  });

  it('si la sala se corta esperando, lo dice', async () => {
    const sala = new SalaFalsa();
    const sesion = new SesionRemota(
      eventos(),
      async () => ({ token: 'token', url: 'wss://voz.test' }),
      () => sala as never,
    );
    const envio = sesion.enviarTexto('hola');
    const fallo = expect(envio).rejects.toThrow(/Se corto la conexion/);
    await vi.waitFor(() => expect(sala.connect).toHaveBeenCalledOnce());
    await new Promise((r) => setTimeout(r, 0));
    sala.emitir(RoomEvent.Disconnected);
    await fallo;
  });
});
