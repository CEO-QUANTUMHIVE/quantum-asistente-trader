/**
 * Los canales entre el proceso principal y el orbe.
 *
 * Fase 1 no tiene servidor local ni puerto: el núcleo vive en el proceso
 * principal y el orbe le habla por IPC. Toda la superficie es esta.
 */

export const CANALES = {
  // renderer → main
  conectar: 'orbe:conectar',
  desconectar: 'orbe:desconectar',
  audio: 'orbe:audio',
  texto: 'orbe:texto',
  herramienta: 'orbe:herramienta',
  listarFuentes: 'orbe:listar-fuentes',
  elegirFuente: 'orbe:elegir-fuente',
  vision: 'orbe:vision',
  modoAprendizaje: 'orbe:modo-aprendizaje',
  elegirVoz: 'orbe:elegir-voz',
  probarVoz: 'orbe:probar-voz',
  expandir: 'orbe:expandir',
  posicionOrbe: 'orbe:posicion',
  moverOrbe: 'orbe:mover',
  frenar: 'orbe:frenar',
  salir: 'orbe:salir',
  conexionesTrader: 'trader:conexiones',
  conectarTradingViewWeb: 'trader:conectar-tv-web',
  conectarTradingViewDesktop: 'trader:conectar-tv-desktop',
  conectarMt5: 'trader:conectar-mt5',
  guardarClaveMt5: 'trader:guardar-clave-mt5',
  estadoClaveMt5: 'trader:estado-clave-mt5',
  abrirCentroControl: 'centro:abrir',

  // main → renderer
  estado: 'orbe:estado',
  textoModelo: 'orbe:texto-modelo',
  audioModelo: 'orbe:audio-modelo',
  transcripcionUsuario: 'orbe:transcripcion-usuario',
  turnoFin: 'orbe:turno-fin',
  interrumpido: 'orbe:interrumpido',
  desconexionInactividad: 'orbe:desconexion-inactividad',
  /** Se cerró una operación en MT5: el orbe se lo cuenta al agente. */
  operacionCerrada: 'orbe:operacion-cerrada',
  error: 'orbe:error',

  // Auto-updater
  actualizacionDisponible: 'actualizacion:disponible',
  actualizacionNoDisponible: 'actualizacion:no-disponible',
  actualizacionError: 'actualizacion:error',
  actualizacionProgreso: 'actualizacion:progreso',
  actualizacionLista: 'actualizacion:lista',

  // centro de control ↔ main
  centroMemoria: 'centro:memoria',
  centroEventos: 'centro:eventos',
  centroEstado: 'centro:estado',
  centroPerfil: 'centro:perfil',
  centroPerfilGuardar: 'centro:perfil-guardar',
  centroBitacora: 'centro:bitacora',
  centroBots: 'centro:bots',
  // Escritura desde el panel: la persona anota su psicología y sus errores.
  centroBitacoraAnotar: 'centro:bitacora-anotar',
  centroConocimiento: 'centro:conocimiento',
  centroEstrategia: 'centro:estrategia',
  // Panel multi-cuentas: el pasillo entre instancias y el grupo que recibe.
  replicacionEstado: 'replicacion:estado',
  replicacionGuardarGrupo: 'replicacion:guardar-grupo',
  replicacionBorrarGrupo: 'replicacion:borrar-grupo',
  replicacionGuardarRegla: 'replicacion:guardar-regla',
  replicacionAutorizarLive: 'replicacion:autorizar-live',
  replicacionEjecutar: 'replicacion:ejecutar',
  // main → renderer: cómo contestó cada máquina después del botón.
  replicacionResultado: 'replicacion:resultado',
} as const;

export type Canal = (typeof CANALES)[keyof typeof CANALES];

/**
 * Voces del motor de voz remoto (Azure GPT Real-Time / OpenAI Realtime).
 * Elegir una no cuesta nada hasta que se conecta: se aplica recien en la
 * proxima vez que se prenda el microfono.
 */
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
export type VozDisponible = (typeof VOCES_DISPONIBLES)[number];

/**
 * Una operación recién cerrada en MT5 que nadie anotó. Sin precios: el agente
 * no los lee en voz alta y no hacen falta para preguntar. El positionId es
 * para anotar la respuesta en la bitácora.
 */
export interface CierreAviso {
  positionId: string;
  simbolo: string;
  lado: 'compra' | 'venta';
  volumen: number;
  profit: number;
  motivoCierre?: string;
  cerradaEn: string;
}

/** Nombres propios, para que se entienda de un vistazo quien es varon y quien mujer. */
export const NOMBRE_VOZ: Record<VozDisponible, string> = {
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

export interface EstadoOrbe {
  sesion: 'cerrada' | 'conectando' | 'lista' | 'error';
  voz: VozDisponible;
  /**
   * No está `escuchando`: el micrófono vive en el orbe y el proceso principal
   * no tiene cómo saber si está abierto. Si lo publicara igual, cada vez que
   * cambia otra cosa —que el modelo empiece a hablar, sin ir más lejos— el
   * estado que llega pisaría al del orbe y la luz del micrófono se apagaría
   * con el micrófono todavía abierto. Lo mismo que ya pasa con `expandido`,
   * pero al revés: manda el que tiene la cosa en la mano.
   */
  observando: boolean;
  aprendiendo: boolean;
  hablando: boolean;
  frenado: boolean;
  /**
   * Si el chat está desplegado. Lo manda el proceso principal, que es el que
   * redimensiona la ventana. Si el renderer llevara su propia copia, el tamaño
   * de la ventana y lo que se dibuja adentro podrían quedar en desacuerdo —y
   * quedan, en cuanto algo redimensiona sin pasar por el click del usuario.
   */
  expandido: boolean;
  fuente: string | null;
  ventana: string | null;
  detalle?: string;
}

export type EstadoConexionTrader =
  | 'desconectado'
  | 'conectando'
  | 'conectado'
  | 'requiere_accion'
  | 'error';

/** Pareo de la Clave API del MCP de MetaTrader 5, que se hace UNA sola vez. */
export interface PareoMcp {
  /** 'pendiente': no hay clave. 'lista': hay y el terminal la aceptó. 'rechazada': MT5 dice que ya no sirve. */
  estado: 'pendiente' | 'lista' | 'rechazada';
  detalle: string;
}

export interface ConexionTrader {
  estado: EstadoConexionTrader;
  titulo: string;
  detalle: string;
  pareo?: PareoMcp;
}

export interface EstadoConexionesTrader {
  vm: string;
  tradingViewWeb: ConexionTrader;
  tradingViewDesktop: ConexionTrader;
  mt5: ConexionTrader & { cuentas: string[]; cuentaActiva?: string };
}

/**
 * Cómo se reparte la plata en una cuenta que recibe la copia.
 *
 * Vive acá y no en el seguidor porque la elige la persona desde el panel, que
 * es el renderer: si el tipo viviera del lado del proceso principal, el
 * renderer no podría escribirlo sin arrastrar `ws` con él.
 */
export type ReglaTamano =
  | { modo: 'riesgo_pct'; valor: number }
  | { modo: 'lote_fijo'; valor: number }
  | { modo: 'divisor'; valor: number };

export interface CuentaReplicacion {
  login: string;
  servidor: string;
  demo: boolean;
  nombre: string;
}

export interface InstanciaReplicacion {
  instanciaId: string;
  nombre: string;
  online: boolean;
  cuentas: CuentaReplicacion[];
}

export interface GrupoReplicacion {
  grupoId: string;
  nombre: string;
  miembros: Array<{ instanciaId: string; login: string }>;
}

export interface EstadoReplicacion {
  /** Sin motor compilado no hay pasillo: la sección lo dice y no manda nada. */
  motorConfigurado: boolean;
  conectado: boolean;
  instanciaId: string;
  nombre: string;
  instancias: InstanciaReplicacion[];
  grupos: GrupoReplicacion[];
  /** La regla de cada cuenta, por `instanciaId:login`. */
  reglas: Record<string, ReglaTamano>;
  /** Las cuentas de este equipo con dinero real que ya quedaron autorizadas. */
  autorizadasLive: string[];
  /** Si algo salió mal al armar el estado, se dice acá y no se calla. */
  motivo?: string;
}

export interface ResultadoReplicacion {
  instanciaId: string;
  ok: boolean;
  detalle: string;
}

/**
 * Lo que se manda al grupo cuando se aprieta el botón.
 *
 * La decisión es de una sola persona y de un solo lugar: esto sólo dice qué
 * hizo, no por qué. El tamaño de cada cuenta lo calcula cada máquina con su
 * propia regla, así que ni siquiera viaja el lote de la cuenta que decide.
 */
export interface OrdenReplicacion {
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

/** Formato del audio, para que el orbe no tenga que adivinarlo. */
export const AUDIO = {
  entradaHz: 16_000,
  salidaHz: 24_000,
} as const;
