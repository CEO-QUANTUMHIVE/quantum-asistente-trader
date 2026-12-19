/**
 * El puente entre el orbe y el proceso principal.
 *
 * Superficie mínima y explícita: el renderer no ve `ipcRenderer` crudo ni
 * puede inventar un canal. Cada argumento se vuelve a validar del otro lado.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  AUDIO,
  CANALES,
  VOCES_DISPONIBLES,
  type CierreAviso,
  type EstadoConexionesTrader,
  type EstadoOrbe,
  type EstadoReplicacion,
  type GrupoReplicacion,
  type OrdenReplicacion,
  type ReglaTamano,
  type ResultadoReplicacion,
  type VozDisponible,
} from '../canales.js';

type ActualizacionInfo = { version: string };
type ActualizacionProgreso = { porcentaje: number; bytesPerSecond: number };
type ActualizacionError = { mensaje: string };

type Baja = () => void;

function escuchar<T>(canal: string, manejar: (carga: T) => void): Baja {
  const oyente = (_evento: IpcRendererEvent, carga: T): void => manejar(carga);
  ipcRenderer.on(canal, oyente);
  return () => ipcRenderer.off(canal, oyente);
}

const api = {
  audio: AUDIO,
  voces: VOCES_DISPONIBLES,

  // --- sesión ------------------------------------------------------------
  conectar: (): Promise<EstadoOrbe> => ipcRenderer.invoke(CANALES.conectar),
  desconectar: (): Promise<EstadoOrbe> => ipcRenderer.invoke(CANALES.desconectar),
  estadoActual: (): Promise<EstadoOrbe> => ipcRenderer.invoke('orbe:estado-actual'),

  // --- hablar ------------------------------------------------------------
  /** Un pedazo de micrófono: PCM 16 bits, 16 kHz, mono. */
  enviarAudio: (pcm: ArrayBuffer): void => ipcRenderer.send(CANALES.audio, pcm),
  enviarTexto: (texto: string): Promise<boolean> => ipcRenderer.invoke(CANALES.texto, texto),
  tokenMotor: (voz: VozDisponible): Promise<{ token: string; url: string }> =>
    ipcRenderer.invoke('orbe:token-motor', voz),
  ejecutarHerramienta: (nombre: string, args: Record<string, unknown>): Promise<string> =>
    ipcRenderer.invoke(CANALES.herramienta, nombre, args),

  // --- ver ---------------------------------------------------------------
  listarFuentes: (): Promise<Array<{ source_id: string; name: string }>> =>
    ipcRenderer.invoke(CANALES.listarFuentes),
  elegirFuente: (id: string, nombre: string): Promise<EstadoOrbe> =>
    ipcRenderer.invoke(CANALES.elegirFuente, id, nombre),
  vision: (encendida: boolean): Promise<EstadoOrbe> =>
    ipcRenderer.invoke(CANALES.vision, encendida),
  modoAprendizaje: (activo: boolean): Promise<EstadoOrbe> =>
    ipcRenderer.invoke(CANALES.modoAprendizaje, activo),
  elegirVoz: (voz: VozDisponible): Promise<EstadoOrbe> => ipcRenderer.invoke(CANALES.elegirVoz, voz),
  probarVoz: (voz: VozDisponible): Promise<boolean> => ipcRenderer.invoke(CANALES.probarVoz, voz),

  // --- ventana -----------------------------------------------------------
  expandir: (expandido: boolean): Promise<boolean> => ipcRenderer.invoke(CANALES.expandir, expandido),
  /** Bounds actuales de la ventana del orbe, para anclar el arrastre. */
  posicionOrbe: (): Promise<{ x: number; y: number; width: number; height: number } | null> =>
    ipcRenderer.invoke(CANALES.posicionOrbe),
  /** Mueve la ventana del orbe a una posición ya calculada por el renderer. */
  moverOrbe: (x: number, y: number): void => ipcRenderer.send(CANALES.moverOrbe, x, y),
  frenar: (activar = true): Promise<EstadoOrbe> => ipcRenderer.invoke(CANALES.frenar, activar),
  salir: (): Promise<boolean> => ipcRenderer.invoke(CANALES.salir),
  conexionesTrader: (): Promise<EstadoConexionesTrader> => ipcRenderer.invoke(CANALES.conexionesTrader),
  conectarTradingViewWeb: (): Promise<EstadoConexionesTrader> =>
    ipcRenderer.invoke(CANALES.conectarTradingViewWeb),
  conectarTradingViewDesktop: (): Promise<EstadoConexionesTrader> =>
    ipcRenderer.invoke(CANALES.conectarTradingViewDesktop),
  conectarMt5: (): Promise<EstadoConexionesTrader> => ipcRenderer.invoke(CANALES.conectarMt5),
  /** Guarda la Clave API del MCP de MetaTrader 5 (cifrada con DPAPI). */
  guardarClaveMt5: (clave: string): Promise<{ guardada: boolean; motivo?: string }> =>
    ipcRenderer.invoke(CANALES.guardarClaveMt5, clave),
  estadoClaveMt5: (): Promise<{ guardada: boolean }> => ipcRenderer.invoke(CANALES.estadoClaveMt5),

  // --- multi-cuentas -------------------------------------------------------
  replicacionEstado: (): Promise<EstadoReplicacion> => ipcRenderer.invoke(CANALES.replicacionEstado),
  replicacionGuardarGrupo: (
    grupo: Partial<GrupoReplicacion> & { nombre: string },
  ): Promise<GrupoReplicacion> => ipcRenderer.invoke(CANALES.replicacionGuardarGrupo, grupo),
  replicacionBorrarGrupo: (grupoId: string): Promise<boolean> =>
    ipcRenderer.invoke(CANALES.replicacionBorrarGrupo, grupoId),
  replicacionGuardarRegla: (clave: string, regla: ReglaTamano | null): Promise<boolean> =>
    ipcRenderer.invoke(CANALES.replicacionGuardarRegla, { clave, regla }),
  replicacionAutorizarLive: (login: string): Promise<{ autorizada: boolean; motivo?: string }> =>
    ipcRenderer.invoke(CANALES.replicacionAutorizarLive, login),
  replicacionEjecutar: (orden: OrdenReplicacion): Promise<ResultadoReplicacion[]> =>
    ipcRenderer.invoke(CANALES.replicacionEjecutar, orden),

  // --- eventos -----------------------------------------------------------
  alEstado: (f: (e: EstadoOrbe) => void): Baja => escuchar(CANALES.estado, f),
  alTexto: (f: (fragmento: string) => void): Baja => escuchar(CANALES.textoModelo, f),
  alAudio: (f: (pcm: Uint8Array) => void): Baja => escuchar(CANALES.audioModelo, f),
  alTranscripcion: (f: (texto: string) => void): Baja =>
    escuchar(CANALES.transcripcionUsuario, f),
  alTurnoFin: (f: () => void): Baja => escuchar(CANALES.turnoFin, f),
  alInterrumpido: (f: () => void): Baja => escuchar(CANALES.interrumpido, f),
  alDesconexionInactividad: (f: (detalle: string) => void): Baja =>
    escuchar(CANALES.desconexionInactividad, f),
  alError: (f: (detalle: string) => void): Baja => escuchar(CANALES.error, f),
  /** Operaciones recién cerradas en MT5 que nadie anotó todavía. */
  alOperacionCerrada: (f: (cierres: CierreAviso[]) => void): Baja =>
    escuchar(CANALES.operacionCerrada, f),
  /** Cómo contestó cada máquina después de apretar el botón del grupo. */
  alReplicacionResultado: (f: (resultado: ResultadoReplicacion) => void): Baja =>
    escuchar(CANALES.replicacionResultado, f),

  // --- auto-updater ------------------------------------------------------
  actualizacionVerificar: (): Promise<{ disponible?: boolean; error?: string }> =>
    ipcRenderer.invoke('actualizacion:verificar'),
  actualizacionInstalar: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('actualizacion:instalar'),
  alActualizacionDisponible: (f: (info: ActualizacionInfo) => void): Baja =>
    escuchar(CANALES.actualizacionDisponible, f),
  alActualizacionNoDisponible: (f: () => void): Baja =>
    escuchar(CANALES.actualizacionNoDisponible, f),
  alActualizacionError: (f: (err: ActualizacionError) => void): Baja =>
    escuchar(CANALES.actualizacionError, f),
  alActualizacionProgreso: (f: (p: ActualizacionProgreso) => void): Baja =>
    escuchar(CANALES.actualizacionProgreso, f),
  alActualizacionLista: (f: (info: ActualizacionInfo) => void): Baja =>
    escuchar(CANALES.actualizacionLista, f),

  // --- centro de control -------------------------------------------------
  abrirCentroControl: (): Promise<void> => ipcRenderer.invoke(CANALES.abrirCentroControl),
  centroMemoria: (limite?: number): Promise<{ entradas: Array<{ id: string; categoria: string; contenido: string; etiquetas: string[]; creadaEn: string }> }> =>
    ipcRenderer.invoke(CANALES.centroMemoria, { limite }),
  centroEventos: (): Promise<{ eventos: Array<{ tipo: string; datos: Record<string, unknown>; cuando: string }> }> =>
    ipcRenderer.invoke(CANALES.centroEventos),
  centroEstado: (): Promise<{ conexiones: EstadoConexionesTrader | null; modo: string }> =>
    ipcRenderer.invoke(CANALES.centroEstado),
  /** El perfil del trader de esta instalación: el nombre en uso y el guardado. */
  centroPerfil: (): Promise<{ enUso: string; guardado: string | null; estrategiaActiva: string | null }> =>
    ipcRenderer.invoke(CANALES.centroPerfil),
  /** Guarda el perfil. Se aplica al reiniciar la app. */
  centroPerfilGuardar: (nombre: string): Promise<{ ok: boolean; mensaje: string }> =>
    ipcRenderer.invoke(CANALES.centroPerfilGuardar, nombre),
  /**
   * Lee la bitácora sin pasar por el modelo. `accion: 'resumen'` trae el
   * calendario agregado; `'dia'` el detalle de una fecha. Si MT5 no contesta,
   * en vez de traer un calendario vacío (que se vería igual que un mes sin
   * operaciones) viene `{ error: ... }` y el panel lo muestra tal cual.
   */
  centroBitacora: (consulta: { accion: 'resumen' | 'dia'; fecha?: string; dias?: number }) =>
    ipcRenderer.invoke(CANALES.centroBitacora, consulta) as Promise<Record<string, unknown>>,
  /** Los bots de MetaTrader 5. `cargar` abre el selector de archivos de Windows. */
  centroBots: (pedido: {
    accion: 'estado' | 'cargar' | 'probar' | 'operar' | 'detener';
    nombre?: string;
    simbolo?: string;
    temporalidad?: string;
  }) => ipcRenderer.invoke(CANALES.centroBots, pedido) as Promise<Record<string, unknown>>,
  /**
   * Escribe en la bitácora desde el panel, por la misma puerta que usa el
   * asistente: si fueran dos, lo que anota uno se pisa con lo del otro. La
   * nota es opcional — se puede anotar sólo un error sin redactar nada.
   */
  centroBitacoraAnotar: (anotacion: {
    fecha: string;
    nota?: string;
    psicologia?: string;
    errores?: string[];
    planRespetado?: boolean;
  }) =>
    ipcRenderer.invoke(CANALES.centroBitacoraAnotar, anotacion) as Promise<Record<string, unknown>>,
} as const;

export type ApiOrbe = typeof api;

contextBridge.exposeInMainWorld('qh', api);
