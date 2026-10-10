import { describe, expect, it } from 'vitest';
import { HubReplicacion } from '../electron/main/trader/replicacion.js';

class SocketFalso {
  static ultimo: SocketFalso | null = null;
  url = '';
  cabeceras: Record<string, string> = {};
  enviados: string[] = [];
  cerrado = false;
  private oyentes: Record<string, Array<(...argumentos: unknown[]) => void>> = {};

  constructor(url: string, opciones: { headers: Record<string, string> }) {
    this.url = url;
    this.cabeceras = opciones.headers;
    SocketFalso.ultimo = this;
  }

  on(evento: string, cb: (...argumentos: unknown[]) => void): void {
    (this.oyentes[evento] ??= []).push(cb);
  }

  disparar(evento: string, ...argumentos: unknown[]): void {
    for (const cb of this.oyentes[evento] ?? []) cb(...argumentos);
  }

  send(datos: string): void {
    this.enviados.push(datos);
  }

  close(): void {
    this.cerrado = true;
  }

  mensajes(): Array<Record<string, unknown>> {
    return this.enviados.map((json) => JSON.parse(json) as Record<string, unknown>);
  }
}

function hub(opciones: Record<string, unknown> = {}) {
  const instancia = new HubReplicacion({
    url: 'https://voz.quantum.test/',
    claveProducto: 'clave-secreta',
    usuario: 'sergio',
    nombre: 'VPS-1',
    instanciaId: 'inst-1',
    cuentas: [{ login: '1001', servidor: 'Broker', demo: false, nombre: 'Fondeo 1' }],
    WebSocketImpl: SocketFalso as never,
    ...opciones,
  });
  instancia.conectar();
  return instancia;
}

describe('cliente del hub de replicación', () => {
  it('sale hacia el motor con la clave del producto en la cabecera', () => {
    hub();

    expect(SocketFalso.ultimo?.url).toBe('https://voz.quantum.test/api/replicacion');
    expect(SocketFalso.ultimo?.cabeceras['X-Clave-Producto']).toBe('clave-secreta');
  });

  it('al abrir anuncia quién es y qué cuentas tiene', () => {
    hub();

    SocketFalso.ultimo?.disparar('open');

    expect(SocketFalso.ultimo?.mensajes()[0]).toMatchObject({
      v: 1,
      tipo: 'registro',
      instanciaId: 'inst-1',
      nombre: 'VPS-1',
      cuentas: [{ login: '1001', demo: false }],
    });
  });

  it('una orden que llega se entrega como evento', () => {
    const instancia = hub();
    const recibidas: unknown[] = [];
    instancia.on('orden', (mensaje) => recibidas.push(mensaje));

    SocketFalso.ultimo?.disparar(
      'message',
      Buffer.from(JSON.stringify({ v: 1, tipo: 'orden', id: 'o-1', grupoId: 'mesa', accion: 'abrir' })),
    );

    expect(recibidas).toHaveLength(1);
    expect(recibidas[0]).toMatchObject({ id: 'o-1', accion: 'abrir' });
  });

  it('el resultado de otra máquina también llega', () => {
    const instancia = hub();
    const resultados: unknown[] = [];
    instancia.on('resultado', (mensaje) => resultados.push(mensaje));

    SocketFalso.ultimo?.disparar(
      'message',
      Buffer.from(JSON.stringify({ v: 1, tipo: 'resultado', id: 'o-1', ok: true, detalle: 'enviada' })),
    );

    expect(resultados).toHaveLength(1);
  });

  it('lo que no sea JSON se descarta sin romper', () => {
    const instancia = hub();
    const recibidas: unknown[] = [];
    instancia.on('orden', (mensaje) => recibidas.push(mensaje));

    SocketFalso.ultimo?.disparar('message', Buffer.from([0xff, 0xfe, 0x22]));
    SocketFalso.ultimo?.disparar('message', 'no es un objeto');

    expect(recibidas).toHaveLength(0);
  });

  it('publicar sin conexión no tira nada', () => {
    const instancia = new HubReplicacion({
      url: 'https://voz.quantum.test',
      claveProducto: 'clave-secreta',
      usuario: 'sergio',
      nombre: 'VPS-1',
      instanciaId: 'inst-1',
      WebSocketImpl: SocketFalso as never,
    });

    expect(() =>
      instancia.publicar({
        v: 1,
        tipo: 'orden',
        id: 'o-1',
        grupoId: 'mesa',
        origen: 'inst-1',
        accion: 'abrir',
      }),
    ).not.toThrow();
  });

  it('al cerrar vuelve a quedar como desconectado', () => {
    const instancia = hub();
    SocketFalso.ultimo?.disparar('open');
    expect(instancia.online).toBe(true);

    SocketFalso.ultimo?.disparar('close');

    expect(instancia.online).toBe(false);
  });

  it('desconectar cierra el socket y no reintenta', () => {
    const instancia = hub({ retrasar: async () => {} });
    SocketFalso.ultimo?.disparar('open');

    instancia.desconectar();

    expect(SocketFalso.ultimo?.cerrado).toBe(true);
    expect(instancia.online).toBe(false);
  });

  it('no manda nada mientras el socket todavía está conectando', () => {
    // Es el error real que apareció al correr la app: `ws` lanza en vez de
    // encolar si se le manda algo con readyState 0, y `refrescar()` corre
    // apenas se llama `conectar()`, así que el registro salía volando con un
    // rechazo sin dueño y la máquina nunca aparecía en línea.
    class SocketConectando extends SocketFalso {
      readyState = 0;

      send(datos: string): void {
        if (this.readyState !== 1) {
          throw new Error(`WebSocket is not open: readyState ${this.readyState} (CONNECTING)`);
        }
        super.send(datos);
      }
    }

    const instancia = new HubReplicacion({
      url: 'https://voz.quantum.test/',
      claveProducto: 'clave-secreta',
      usuario: 'sergio',
      nombre: 'VPS-1',
      instanciaId: 'inst-1',
      cuentas: [{ login: '1001', servidor: 'Broker', demo: true, nombre: '1001' }],
      WebSocketImpl: SocketConectando as never,
      retrasar: async () => {},
    });
    instancia.conectar();

    expect(instancia.online).toBe(false);
    expect(() => instancia.cambiarCuentas([])).not.toThrow();
    expect(SocketFalso.ultimo?.enviados).toEqual([]);

    // El parche no puede comerse el registro: al abrir, sale igual.
    const socket = SocketFalso.ultimo as SocketConectando | null;
    if (socket) socket.readyState = 1;
    socket?.disparar('open');

    expect(instancia.online).toBe(true);
    expect(SocketFalso.ultimo?.mensajes()).toEqual([
      expect.objectContaining({ tipo: 'registro', instanciaId: 'inst-1', nombre: 'VPS-1' }),
    ]);
  });
});
