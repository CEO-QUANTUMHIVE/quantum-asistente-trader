import { EventEmitter } from 'node:events';
import { Buffer } from 'node:buffer';
import { Room, ConnectionState, DisconnectReason } from 'livekit-client';
import {
  METODO_HERRAMIENTAS,
  atenderPedidoHerramienta,
  type EjecutarHerramienta,
} from './rpc-herramientas.js';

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

export type OpcionesSesionMotor = {
  motorUrl: string;
  claveProducto: string;
  usuario: string;
  /**
   * Quien ejecuta las herramientas que el agente pide por RPC. Sin esto la
   * sesion igual registra el metodo, pero contesta un error tipado que dice
   * que este cliente no ejecuta herramientas (ver rpc-herramientas.ts).
   */
  ejecutarHerramienta?: EjecutarHerramienta;
};

export type EstadoSesionMotor = 'cerrada' | 'conectando' | 'lista' | 'error';

export class SesionLive extends EventEmitter {
  estados: EstadoSesionMotor = 'cerrada';
  private readonly opts: OpcionesSesionMotor;
  private readonly bufferMic: Buffer[] = [];
  private room: Room | null = null;

  constructor(opts: OpcionesSesionMotor) {
    super();
    this.opts = opts;
  }

  async conectar(): Promise<void> {
    if (this.estados === 'conectando' || this.estados === 'lista') return;
    this.cambiarEstado('conectando');

    const tokenResp = await fetch(`${this.opts.motorUrl}/api/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Clave-Producto': this.opts.claveProducto,
      },
      body: JSON.stringify({ usuario: this.opts.usuario }),
    });

    if (!tokenResp.ok) {
      let detalle = `${tokenResp.status}`;
      try {
        const j = (await tokenResp.json()) as { error?: string };
        if (j?.error) detalle += ` ${j.error}`;
      } catch {
        // ignore
      }
      this.cambiarEstado('error');
      throw new Error(`Error del motor de voz (${detalle.trim()})`);
    }

    const { token, url, sala, agente } = (await tokenResp.json()) as {
      token: string;
      url: string;
      sala: string;
      agente: string;
    };

    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;

    // Se registra ANTES de conectar: el agente pide herramientas apenas
    // entra, y sin el metodo registrado LiveKit contesta "Method not
    // supported at destination" para todas.
    room.registerRpcMethod(METODO_HERRAMIENTAS, ({ payload }) =>
      atenderPedidoHerramienta(payload, this.opts.ejecutarHerramienta, 'SesionLive'),
    );

    void agente;
    void sala;

    room.on('connected', () => {
      this.cambiarEstado('lista');
      this.emit('lista');
    });

    room.on('disconnected', (razon?: DisconnectReason) => {
      const intencional = this.estados === 'cerrada';
      this.cambiarEstado('cerrada');
      if (!intencional) {
        this.emit('error', `LiveKit desconectado: ${String(razon ?? 'sin causa')}`);
      }
    });

    room.on('dataReceived', (payload: Uint8Array) => {
      this.onDatoRecibido(payload);
    });

    room.on('trackSubscribed', () => {
      // En este pase el audio del modelo viaja por data channel como PCM crudo,
      // no por track de LiveKit. Mantenemos el handler como no-op por si en el
      // futuro se quiere recibir el track directo.
    });

    await room.connect(url, token);
    await room.localParticipant.setMicrophoneEnabled(true);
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
  }

  enviarCuadro(_jpeg: Buffer): void {
    // Vision fuera de alcance en este pase. La firma se conserva.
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

  private cambiarEstado(proximo: EstadoSesionMotor): void {
    if (this.estados === proximo) return;
    this.estados = proximo;
    this.emit('estado', proximo);
  }

  private publicar(msg: MensajeElectron): void {
    const json = JSON.stringify(msg);
    const bytes = new TextEncoder().encode(json);
    void this.room?.localParticipant.publishData(bytes, { reliable: true });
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
        const _exhaustivo: never = mensaje;
        void _exhaustivo;
      }
    }
  }
}

// Export para que el import no marque `ConnectionState` y `DisconnectReason` como usados solo de tipos.
export const __tipoRoomState = ConnectionState;
