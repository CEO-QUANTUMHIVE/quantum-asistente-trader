import {
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TranscriptionSegment,
} from 'livekit-client';
import type { CierreAviso } from '../../electron/canales.js';

export type EstadoSesionRemota = 'cerrada' | 'conectando' | 'lista' | 'error';

export type EventosSesionRemota = {
  estado: (estado: EstadoSesionRemota) => void;
  transcripcion: (segmentos: TranscriptionSegment[], esAgente: boolean) => void;
  hablando: (hablando: boolean) => void;
  error: (detalle: string) => void;
  herramienta: (nombre: string, args: Record<string, unknown>) => Promise<string>;
  modoAprendizaje?: (activo: boolean) => void;
};

type PedidoHerramienta = {
  nombre: string;
  args?: Record<string, unknown>;
  trace_id?: string;
};

/**
 * El otro extremo del worker de SOLO-MOTOR-DE-VOZ.
 *
 * LiveKit vive en el renderer porque ahi existe WebRTC. Electron main no
 * recibe claves de Azure, audio PCM ni tokens permanentes: el renderer pide
 * un JWT temporal, publica el microfono como track y usa `lk.chat` para texto.
 */
/** El agente tarda entre 7 y 11 s en estar listo; el triple cubre una red lenta. */
const ESPERA_AGENTE_LISTO_MS = 30_000;

export class SesionRemota {
  private sala: Room | null = null;
  private conectando: Promise<void> | null = null;
  private compartiendoPantalla = false;
  private modoAprendizajeActivo = false;
  private readonly audios = new Set<HTMLMediaElement>();

  constructor(
    private readonly eventos: EventosSesionRemota,
    private readonly obtenerToken: () => Promise<{ token: string; url: string }>,
    private readonly crearSala: () => Room = () => new Room({
      adaptiveStream: true,
      dynacast: true,
      // Sin cancelación de eco, la voz del asistente que sale por los
      // parlantes entra al micrófono, se transcribe como si hablara la
      // persona y corta la frase a la mitad (21/12/2026). Son los valores por
      // defecto de livekit-client; quedan explícitos para que nadie los apague.
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    }),
  ) {}

  async conectar(): Promise<void> {
    if (this.sala?.state === 'connected') return;
    if (this.conectando) return this.conectando;
    this.conectando = this.abrir();
    try {
      await this.conectando;
    } finally {
      this.conectando = null;
    }
  }

  private async abrir(): Promise<void> {
    this.eventos.estado('conectando');
    try {
      const datos = await this.obtenerToken();

      const sala = this.crearSala();
      this.sala = sala;
      sala.registerRpcMethod('quantum.desktop.tool', async ({ payload }) => {
        let pedido: PedidoHerramienta;
        try {
          pedido = JSON.parse(payload) as PedidoHerramienta;
        } catch {
          return 'Error: pedido de herramienta invalido.';
        }
        if (!pedido || typeof pedido.nombre !== 'string') {
          return 'Error: falta el nombre de la herramienta.';
        }
        const args =
          pedido.args && typeof pedido.args === 'object' && !Array.isArray(pedido.args)
            ? pedido.args
            : {};
        // trace_id viaja como un campo mas de args: asi llega a ejecutarUna()
        // sin tocar la firma de EventosSesionRemota.herramienta ni el puente
        // IPC, que ya pasan args de punta a punta sin inspeccionarlo.
        if (typeof pedido.trace_id === 'string' && pedido.trace_id) {
          args['_trace_id'] = pedido.trace_id;
        }
        return this.eventos.herramienta(pedido.nombre, args);
      });
      sala.on(RoomEvent.TrackSubscribed, this.alTrack);
      sala.on(RoomEvent.TranscriptionReceived, (segmentos, participante) => {
        this.eventos.transcripcion(
          segmentos,
          participante?.identity !== sala.localParticipant.identity,
        );
      });
      sala.on(RoomEvent.ActiveSpeakersChanged, (participantes) => {
        const hablaElAgente = participantes.some(
          (p) => p.identity !== sala.localParticipant.identity,
        );
        this.eventos.hablando(hablaElAgente);
      });
      sala.on(RoomEvent.Disconnected, () => {
        if (this.sala === sala) this.sala = null;
        this.limpiarAudios();
        this.eventos.hablando(false);
        this.eventos.estado('cerrada');
      });
      sala.on(RoomEvent.Reconnected, () => {
        this.eventos.estado('lista');
        if (this.modoAprendizajeActivo) void this.reenviarModoAprendizaje(sala);
      });

      await sala.connect(datos.url, datos.token);
      this.eventos.estado('lista');
      if (this.modoAprendizajeActivo) await this.enviarModoAprendizaje(sala, true);
    } catch (error) {
      this.sala = null;
      this.eventos.estado('error');
      const detalle = error instanceof Error ? error.message : String(error);
      this.eventos.error(`No se pudo conectar al motor remoto: ${detalle}`);
      throw error;
    }
  }

  private readonly alTrack = (
    track: RemoteTrack,
    _publicacion: RemoteTrackPublication,
    _participante: RemoteParticipant,
  ): void => {
    if (track.kind !== Track.Kind.Audio) return;
    const audio = track.attach();
    audio.autoplay = true;
    this.audios.add(audio);
    document.body.append(audio);
    void audio.play().catch(() => {
      this.eventos.error('Windows bloqueo la reproduccion de audio del asistente.');
    });
  };

  async microfono(activar: boolean): Promise<void> {
    if (activar) await this.conectar();
    if (!this.sala) return;
    await this.sala.localParticipant.setMicrophoneEnabled(activar);
  }

  /**
   * Publica la ventana elegida como una pista WebRTC. Electron resuelve el
   * selector del sistema contra la fuente elegida por el usuario: no hay
   * captura oculta ni un flujo de imagen paralelo al motor de voz.
   */
  async pantalla(activar: boolean): Promise<void> {
    if (activar) await this.conectar();
    if (!this.sala || this.compartiendoPantalla === activar) return;
    await this.sala.localParticipant.setScreenShareEnabled(activar, {
      audio: false,
    });
    this.compartiendoPantalla = activar;
  }

  async modoAprendizaje(activar: boolean): Promise<void> {
    if (!activar && !this.sala) {
      this.modoAprendizajeActivo = false;
      return;
    }
    await this.conectar();
    if (!this.sala) throw new Error('La sala remota no esta conectada.');
    await this.enviarModoAprendizaje(this.sala, activar);
    this.modoAprendizajeActivo = activar;
  }

  /**
   * Le cuenta al agente que se cerraron operaciones, para que pregunte lo
   * mínimo y lo anote en la bitácora. Sin sala abierta no hace nada: no se
   * abre una conversación sólo para preguntar. Devuelve si lo pudo avisar.
   */
  async avisarCierre(cierres: CierreAviso[]): Promise<boolean> {
    const sala = this.sala;
    if (!sala || cierres.length === 0) return false;
    const destinoIdentity = await this.esperarAgente(sala);
    await sala.localParticipant.performRpc({
      destinationIdentity: destinoIdentity,
      method: 'quantum.agente.cierre',
      payload: JSON.stringify({ cierres }),
      responseTimeout: 10_000,
    });
    return true;
  }

  async enviarTexto(texto: string): Promise<void> {
    await this.conectar();
    if (!this.sala) throw new Error('La sala remota no esta conectada.');
    await this.esperarAgenteListo(this.sala);
    await this.sala.localParticipant.sendText(texto, { topic: 'lk.chat' });
  }

  async desconectar(): Promise<void> {
    const sala = this.sala;
    this.sala = null;
    if (sala) await sala.disconnect();
    this.compartiendoPantalla = false;
    this.modoAprendizajeActivo = false;
    this.limpiarAudios();
    this.eventos.hablando(false);
    this.eventos.estado('cerrada');
  }

  private limpiarAudios(): void {
    for (const audio of this.audios) {
      audio.pause();
      audio.remove();
    }
    this.audios.clear();
  }

  private async enviarModoAprendizaje(sala: Room, activo: boolean): Promise<void> {
    const destinoIdentity = await this.esperarAgente(sala);
    await sala.localParticipant.performRpc({
      destinationIdentity: destinoIdentity,
      method: 'quantum.agente.modo',
      payload: JSON.stringify({ modo_aprendizaje: activo }),
      responseTimeout: 10_000,
    });
  }

  private async reenviarModoAprendizaje(sala: Room): Promise<void> {
    try {
      await this.enviarModoAprendizaje(sala, true);
    } catch (error) {
      this.modoAprendizajeActivo = false;
      this.eventos.modoAprendizaje?.(false);
      const detalle = error instanceof Error ? error.message : String(error);
      this.eventos.error(`No se pudo restaurar Modo Aprendizaje: ${detalle}`);
    }
  }

  /**
   * LiveKit no guarda los mensajes: lo que se manda antes de que el agente
   * escuche se pierde sin error. Publica su estado en `lk.agent.state`, y sale
   * de `initializing` cuando ya registró el chat.
   */
  private async esperarAgenteListo(sala: Room): Promise<void> {
    const listo = (): boolean =>
      [...sala.remoteParticipants.values()].some((p) => {
        const estado = p.attributes?.['lk.agent.state'];
        return Boolean(estado) && estado !== 'initializing';
      });
    if (listo()) return;
    await new Promise<void>((resolve, reject) => {
      const revisar = (): void => {
        if (!listo()) return;
        limpiar();
        resolve();
      };
      const alCortar = (): void => {
        limpiar();
        reject(new Error('Se corto la conexion antes de que entrara el asistente.'));
      };
      const espera = globalThis.setTimeout(() => {
        limpiar();
        reject(new Error('El asistente no termino de conectarse. Volve a mandar el mensaje.'));
      }, ESPERA_AGENTE_LISTO_MS);
      const limpiar = (): void => {
        globalThis.clearTimeout(espera);
        sala.off(RoomEvent.ParticipantAttributesChanged, revisar);
        sala.off(RoomEvent.ParticipantConnected, revisar);
        sala.off(RoomEvent.Disconnected, alCortar);
      };
      sala.on(RoomEvent.ParticipantAttributesChanged, revisar);
      sala.on(RoomEvent.ParticipantConnected, revisar);
      sala.on(RoomEvent.Disconnected, alCortar);
    });
  }

  private async esperarAgente(sala: Room): Promise<string> {
    const conectado = sala.remoteParticipants.values().next().value as RemoteParticipant | undefined;
    if (conectado) return conectado.identity;

    return new Promise<string>((resolve, reject) => {
      const alConectar = (participante: RemoteParticipant): void => {
        limpiar();
        resolve(participante.identity);
      };
      const espera = globalThis.setTimeout(() => {
        limpiar();
        reject(new Error('El agente no entro a la sala dentro de 10 segundos.'));
      }, 10_000);
      const limpiar = (): void => {
        globalThis.clearTimeout(espera);
        sala.off(RoomEvent.ParticipantConnected, alConectar);
      };
      sala.on(RoomEvent.ParticipantConnected, alConectar);
    });
  }
}
