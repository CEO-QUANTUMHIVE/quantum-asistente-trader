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
  error: 'orbe:error',

  // centro de control ↔ main
  centroMemoria: 'centro:memoria',
  centroEventos: 'centro:eventos',
  centroEstado: 'centro:estado',
  centroBitacora: 'centro:bitacora',
  // Escritura desde el panel: la persona anota su psicología y sus errores.
  centroBitacoraAnotar: 'centro:bitacora-anotar',
  centroConocimiento: 'centro:conocimiento',
  centroEstrategia: 'centro:estrategia',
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

/** Formato del audio, para que el orbe no tenga que adivinarlo. */
export const AUDIO = {
  entradaHz: 16_000,
  salidaHz: 24_000,
} as const;
