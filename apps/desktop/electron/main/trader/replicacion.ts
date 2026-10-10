/**
 * El lado de cada escritorio del pasillo entre instancias (`replicacion.py`).
 *
 * El hub vive en el motor y no entiende nada de órdenes: reenvía bytes dentro
 * de una organización. Acá se arman esos bytes y se atiende lo que llega.
 *
 * Sale hacia afuera, nunca escucha: ninguna máquina tiene que abrir un puerto
 * ni tocar un firewall para que las demás le lleguen.
 */

import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

/** Lo mínimo que hace falta de un socket, para poder fingirlo en las pruebas. */
interface SocketFingible {
  on(evento: string, cb: (...argumentos: never[]) => void): void;
  close(): void;
  send(datos: string): void;
  /**
   * 0 conectando, 1 abierto, 2 cerrando, 3 cerrado.
   *
   * Opcional porque los fakes de las pruebas no lo traen: sin él, "en línea"
   * sólo quería decir "ya llamé al constructor", que es una mentira durante
   * los primeros milisegundos.
   */
  readonly readyState?: number;
}

type ConstructorSocket = new (
  url: string,
  opciones: { headers: Record<string, string> },
) => SocketFingible;

export interface CuentaInstancia {
  login: string;
  servidor: string;
  demo: boolean;
  nombre: string;
}

export type MensajeReplicacion =
  | { v: 1; tipo: 'registro'; instanciaId: string; nombre: string; cuentas: CuentaInstancia[] }
  | {
      v: 1;
      tipo: 'orden';
      id: string;
      grupoId: string;
      origen: string;
      accion: 'abrir' | 'cerrar' | 'mover_sl';
      simbolo?: string;
      lado?: 'compra' | 'venta';
      tipoOrden?: 'mercado' | 'limite' | 'stop';
      precio?: number;
      loteReferencia?: number;
      sl?: number | null;
      tp?: number | null;
      positionId?: string;
      movimiento?: { sl?: number | null; tp?: number | null };
    }
  | { v: 1; tipo: 'resultado'; id: string; instanciaId: string; ok: boolean; detalle: string; positionId?: string };

export type OpcionesHub = {
  /** La misma raíz de la que ya sale el token del motor. */
  url: string;
  claveProducto: string;
  usuario: string;
  nombre: string;
  instanciaId: string;
  cuentas?: CuentaInstancia[];
  /** Sólo para las pruebas: nunca abre un socket real por defecto en la suite. */
  WebSocketImpl?: ConstructorSocket;
  /** Sólo para las pruebas: el reintento se espera a mano. */
  retrasar?: (ms: number) => Promise<void>;
};

const ESPERA_REINTENTO_MS = 2_000;

function dormir(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

/**
 * Conexión de un escritorio con el hub.
 *
 * `on('orden', …)` es lo que ejecuta un seguidor; `on('resultado', …)` es lo
 * que mira el maestro para saber si contestaron 4 de 5 o 5 de 5.
 */
export class HubReplicacion extends EventEmitter {
  private socket: SocketFingible | null = null;
  private cerrando = false;
  private cuenta: CuentaInstancia[] = [];
  private readonly espera: (ms: number) => Promise<void>;

  constructor(private readonly opciones: OpcionesHub) {
    super();
    this.espera = opciones.retrasar ?? dormir;
    this.cuenta = opciones.cuentas ?? [];
  }

  /**
   * Abierto de verdad, no "ya se pidió el socket".
   *
   * Abrir tarda, y `ws` lanza si se le manda algo mientras tanto en vez de
   * encolarlo. Contar `socket !== null` como en línea hacía que `refrescar()`,
   * que corre apenas se conecta, intentara publicar el registro con el socket
   * todavía CONNECTING: se perdía el registro y quedaba un rechazo sin dueño.
   * El registro se manda igual en el `open`, que es donde corresponde.
   */
  get online(): boolean {
    return this.socket !== null && this.socket.readyState !== 0;
  }

  cambiarCuentas(cuentas: CuentaInstancia[]): void {
    this.cuenta = cuentas;
    if (this.online) this.publicarRegistro();
  }

  conectar(): void {
    if (this.socket || this.cerrando) return;
    const Constructor = (this.opciones.WebSocketImpl ?? WebSocket) as unknown as ConstructorSocket;
    const url = this.opciones.url.replace(/\/$/, '') + '/api/replicacion';
    let socket: SocketFingible;
    try {
      socket = new Constructor(url, {
        headers: { 'X-Clave-Producto': this.opciones.claveProducto },
      });
    } catch (error) {
      // Un motor apagado no debe frenar la app: se reintenta más tarde.
      this.emitir('error', error);
      void this.reintentar();
      return;
    }
    this.socket = socket;

    socket.on('open', (() => {
      this.emitir('estados', { online: true });
      this.publicarRegistro();
    }) as never);

    socket.on('message', ((datos: unknown) => this.atender(datos)) as never);

    socket.on('close', (() => {
      this.socket = null;
      this.emitir('estados', { online: false });
      if (!this.cerrando) void this.reintentar();
    }) as never);

    socket.on('error', ((error: unknown) => {
      this.emitir('error', error);
    }) as never);
  }

  desconectar(): void {
    this.cerrando = true;
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {
      // Ya estaba cerrado.
    }
  }

  publicar(mensaje: MensajeReplicacion): void {
    const socket = this.socket;
    if (!socket) return;
    // Sólo con el socket abierto. `ws` lanza sobre uno que todavía conecta o
    // que ya está cerrando; el registro llega de todos modos en el `open`, y
    // una orden no puede mandarse antes de estar conectado.
    if (socket.readyState !== undefined && socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify({ ...mensaje, v: 1 }));
    } catch (error) {
      this.emitir('error', error);
    }
  }

  private publicarRegistro(): void {
    this.publicar({
      v: 1,
      tipo: 'registro',
      instanciaId: this.opciones.instanciaId,
      nombre: this.opciones.nombre,
      cuentas: this.cuenta,
    });
  }

  private atender(datos: unknown): void {
    let mensaje: MensajeReplicacion;
    try {
      const texto =
        datos instanceof Buffer
          ? datos.toString('utf-8')
          : datos instanceof ArrayBuffer
            ? Buffer.from(datos).toString('utf-8')
            : String(datos);
      mensaje = JSON.parse(texto) as MensajeReplicacion;
    } catch {
      // Bytes que no son JSON: otro producto usando el mismo motor.
      return;
    }
    if (!mensaje || typeof mensaje !== 'object' || !('tipo' in mensaje)) return;
    if (mensaje.tipo === 'orden' || mensaje.tipo === 'resultado') {
      this.emitir(mensaje.tipo, mensaje);
    }
  }

  private emitir(evento: string, dato: unknown): void {
    this.emit(evento, dato);
  }

  private async reintentar(): Promise<void> {
    await this.espera(ESPERA_REINTENTO_MS);
    if (this.cerrando || this.socket) return;
    this.conectar();
  }
}
