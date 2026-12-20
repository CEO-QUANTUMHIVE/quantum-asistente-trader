/**
 * Proceso principal — Fase 1: el orbe que ve y habla.
 *
 * Una ventana, una sesión con Vertex, y nada más en el medio. Sin servidor
 * local, sin puerto, sin proceso hijo: el modelo con visión y voz ES el
 * producto, y lo único que hay que construir es mostrarle la pantalla,
 * escucharlo y dejarlo hablar.
 *
 * Lo que quedó guardado en el repo y fuera del camino: el Tool Router, el
 * overlay de anotaciones, el seguimiento de ventana y el núcleo Python. Vuelven
 * cuando el copiloto pueda ejecutar algo con consecuencias.
 */

import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, safeStorage, Tray } from 'electron';
import { confirmarVisible } from './trader/cartel.js';
import { Avisos, leerConfigAvisos } from './trader/avisos.js';
import { autoUpdater } from 'electron-updater';
import { instalarRegistro } from './registro-app.js';
import { ActualizacionSegura, actualizarSolo } from './actualizacion-segura.js';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import {
  CANALES,
  NOMBRE_VOZ,
  VOCES_DISPONIBLES,
  type EstadoOrbe,
  type EstadoReplicacion,
  type OrdenReplicacion,
  type ReglaTamano,
  type VozDisponible,
} from '../canales.js';
import { ScreenCapturer, listSources } from './capture.js';
import { ejecutarHerramientas } from './herramientas.js';
import type { LlamadaHerramienta } from './herramientas-definicion.js';
import { ControlInactividad } from './inactividad.js';
import { SesionLive } from './live/sesion-motor-voz.js';
import {
  cargarConfiguracion,
  FaltaMotorUrlError,
  FaltaClaveProductoError,
} from './live/configuracion.js';
import { NavegadorQuantum } from './navegador.js';
import { crearOrbe, crearCentroControl, expandirOrbe, moverOrbeA } from './ventanas.js';
import { InspectorWindows } from './windows-uia.js';
import { MemoriaTrader, nombreSeguro } from './trader/memoria.js';
import { EventosTrader } from './trader/eventos.js';
import { BitacoraTrader, normalizarHistorial } from './trader/bitacora.js';
import { VigiaCierres } from './trader/vigia-cierres.js';
import { ClienteMcpTrader } from './trader/mcp.js';
import { ClaveMt5 } from './trader/clave-mt5.js';
import { Mt5Mcp } from './trader/mt5-mcp.js';
import { AlmacenLimites } from './trader/limites-estrategia.js';
import { GuardianCuenta } from './trader/guardian-cuenta.js';
import { fotoDesdePuente, LibroExposicion, leerConfigSupervisor, SupervisorRiesgo } from './trader/supervisor-riesgo.js';
import { CorteDesvio, leerConfigCorte } from './trader/corte-desvio.js';
import { PerfilTrader, copiarDatosDelNombreAnterior, nombreDelTrader } from './trader/perfil-trader.js';
import { ServicioTrader, type ModoTrading } from './trader/servicio.js';
import { ConexionesTrader } from './trader/conexiones.js';
import { TradingViewDesktop } from './trader/tradingview-desktop.js';
import { generarDiagnosticoTradingView } from './trader/diagnostico-tradingview.js';
import { Mt5Local } from './trader/mt5-local.js';
import { PanelReplicacion } from './trader/panel-replicacion.js';
import { BotsMt5 } from './trader/bots-mt5.js';
import { FiltroNoticias } from './trader/filtro-noticias.js';
import { blindarSalidas } from './consola.js';
import { MotorLocal, usuarioDelEquipo, type EstadoMotor } from './motor-local.js';

// Lo primero y sin condición: si stdout/stderr están rotos (no hay consola
// detrás de una app instalada, o murió la que lanzó Electron), un solo
// `process.stdout.write` tira EPIPE y cierra la app entera. Ver consola.ts.
blindarSalidas();

/**
 * Compatibilidad temporal para los handlers IPC viejos. El renderer nuevo no
 * los usa: texto y voz viajan por LiveKit. Mantener este objeto sin importar
 * `sesion-texto.ts` garantiza que el instalador no empaquete ni ejecute
 * `gcloud`.
 */
class SesionTextoCompat {
  on(_evento?: string, _oyente?: (...args: any[]) => void): this { return this; }
  actualizarContexto(_contexto?: unknown): void {}
  reiniciar(): void {}
  async responder(_texto?: string, _cuadro?: string | null): Promise<void> {}
}

app.setName('Quantum Asistente Trader');

/**
 * Auto-updater: descarga en background y avisa cuando está lista para instalar.
 * El feed apunta al repo quantum-trader-descargas que ya publica los releases.
 */
// El log del proceso principal a un archivo: en la app instalada la consola no
// queda en ningún lado (20/12/2026).
instalarRegistro(join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'QuantumTrader', 'logs', 'app.log'));

autoUpdater.setFeedURL({
  provider: 'github',
  owner: 'CEO-QUANTUMHIVE',
  repo: 'quantum-trader-descargas',
});
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = false; // Pedimos confirmación antes de reinstalar

autoUpdater.on('checking-for-update', () => {
  process.stdout.write('[auto-updater] Buscando actualización...\n');
});
autoUpdater.on('update-available', (info) => {
  process.stdout.write(`[auto-updater] Disponible: ${info.version}\n`);
  avisar(CANALES.actualizacionDisponible, { version: info.version });
});
autoUpdater.on('update-not-available', () => {
  process.stdout.write('[auto-updater] Ya estás en la última versión\n');
  avisar(CANALES.actualizacionNoDisponible);
});
autoUpdater.on('error', (err) => {
  process.stdout.write(`[auto-updater] Error: ${err}\n`);
  avisar(CANALES.actualizacionError, { mensaje: String(err) });
});
autoUpdater.on('download-progress', (progreso) => {
  avisar(CANALES.actualizacionProgreso, { porcentaje: progreso.percent, bytesPerSecond: progreso.bytesPerSecond });
});
// Las dos PC siguen este feed y se instalan solas, nunca con posiciones
// abiertas (20/12/2026). QH_ACTUALIZAR_SOLO=0 deja solo el botón manual.
const actualizacionSegura = new ActualizacionSegura({
  posicionesAbiertas: async () => {
    if (!mt5Local || !(await mt5Local.disponible())) return null;
    return (await mt5Local.riesgo('')).posicionesAbiertas;
  },
  ocupada: async () => botsMt5?.enCurso() ?? null,
  instalar: () => autoUpdater.quitAndInstall(true, true),
  registrar: (texto) => process.stdout.write(`[auto-updater] ${texto}\n`),
});

autoUpdater.on('update-downloaded', (info) => {
  process.stdout.write(`[auto-updater] Descargada: ${info.version}\n`);
  avisar(CANALES.actualizacionLista, { version: info.version });
  if (actualizarSolo(process.env)) void actualizacionSegura.cuandoSePueda(info.version);
});

// Verificar al arrancar (tras 10s para no competir con el boot)
setTimeout(() => {
  autoUpdater.checkForUpdatesAndNotify().catch((e) => process.stdout.write(`[auto-updater] check falló: ${e}\n`));
}, 10_000);

// Re-verificar cada 30 minutos: así las dos PC toman la versión nueva casi a la vez.
setInterval(() => {
  autoUpdater.checkForUpdates().catch((e) => process.stdout.write(`[auto-updater] check periódico falló: ${e}\n`));
}, 30 * 60 * 1000);

const ATAJO_FRENO = 'Control+Shift+F12';

/**
 * El saludo del modo voz, para el mic-on y para probar una voz. Con nombre
 * propio e indicaciones de calidez, pausas y pronunciación: sin esto el
 * modelo de audio nativo lee "Quantum" como se escribe en español y suena mal.
 */
function saludoVoz(voz: VozDisponible): string {
  const nombre = NOMBRE_VOZ[voz];
  return (
    'Saludá una sola vez, con calidez y una sonrisa en la voz, hablando despacio y bien claro. ' +
    'Pronunciá "Quantum" como se dice en inglés — "Kuantum" — nunca como se lee en español. ' +
    `Decí exactamente esto, con una pausa breve después de "Hola" y otra después de "${nombre} de QuantumHive": ` +
    `"Hola, soy ${nombre} de QuantumHive. ¿En qué te ayudo hoy?" ` +
    'No agregues nada más ni digas que esto es una instrucción.'
  );
}

let orbe: BrowserWindow | null = null;
let centroControl: BrowserWindow | null = null;
let bandeja: Tray | null = null;

const capturador = new ScreenCapturer();
const navegador = new NavegadorQuantum();
const inspectorWindows = new InspectorWindows();
let servicioTrader: ServicioTrader | null = null;
let conexionesTrader: ConexionesTrader | null = null;
let botsMt5: BotsMt5 | null = null;
let filtroNoticias: FiltroNoticias | null = null;
let guardianCuenta: GuardianCuenta | null = null;
let supervisorRiesgo: SupervisorRiesgo | null = null;
let corteDesvio: CorteDesvio | null = null;
let perfilTrader: PerfilTrader | null = null;
/** El nombre del trader de esta instalación; vacío hasta que arranca el servicio. */
let nombreTrader = '';
let mt5Local: Mt5Local | null = null;
/** El motor de voz propio de esta PC, si el instalador lo trae. Sin él, se usa el remoto. */
let motorLocal: MotorLocal | null = null;
/** Avisos al celular; se arma junto al guardián y el motor lo usa si falla al arrancar. */
let avisosRef: Avisos | null = null;

function mensajeMotorNoListo(estado: EstadoMotor): string {
  switch (estado.fase) {
    case 'instalando':
      return 'El asistente se está instalando por primera vez: baja unos 430 MB y tarda un par de minutos. Probá de nuevo en un rato.';
    case 'arrancando':
      return 'El asistente está arrancando. Probá de nuevo en unos segundos.';
    case 'error':
      return `No pude arrancar el asistente: ${estado.motivo}`;
    default:
      return 'El asistente no está arrancado.';
  }
}

let claveMt5: ClaveMt5 | null = null;
let mt5Mcp: Mt5Mcp | null = null;
let vigiaCierres: VigiaCierres | null = null;
let memoriaTrader: MemoriaTrader | null = null;
let eventosTrader: EventosTrader | null = null;
let panelReplicacion: PanelReplicacion | null = null;

/**
 * Lo que se muestra cuando no hay pasillo: motor sin configurar y nadie
 * conectado. No es un error, es el estado honesto de una app recién instalada.
 */
const SIN_PANEL: EstadoReplicacion = {
  motorConfigurado: false,
  conectado: false,
  instanciaId: '',
  nombre: '',
  instancias: [],
  grupos: [],
  reglas: {},
  autorizadasLive: [],
};
const tradingViewDesktop = new TradingViewDesktop();
let sesion: SesionLive | null = null;
let sesionPrevia: SesionLive | null = null;
let vozElegida: VozDisponible = 'marin';

function serviciosHerramientas() {
  return {
    inspectorWindows,
    trader: servicioTrader ?? undefined,
    bots: botsMt5 ?? undefined,
    noticias: filtroNoticias ?? undefined,
    tituloVentana: () => estado.ventana,
    aprendiendo: () => estado.aprendiendo === true,
  };
}

// El modo texto no tiene conexión que mantener viva ni credenciales que
// cambien en caliente: se crea una sola vez y se reusa siempre.
const sesionTexto = new SesionTextoCompat();
sesionTexto.on('texto', (fragmento: string) => {
  publicar({ hablando: true });
  avisar(CANALES.textoModelo, fragmento);
});
sesionTexto.on('turno-fin', () => {
  publicar({ hablando: false });
  avisar(CANALES.turnoFin);
});
sesionTexto.on('error', (detalle: string) => avisar(CANALES.error, detalle));

const controlInactividad = new ControlInactividad({
  avisar: () => {
    avisar(
      CANALES.desconexionInactividad,
      '¿Seguís ahí? Si no respondés en cinco minutos voy a desconectarme.',
    );
    sesion?.enviarTexto(
      'Preguntale brevemente al usuario si todavía te necesita. Explicale que, si no responde, la sesión se cerrará en cinco minutos.',
    );
  },
  desconectar: () => {
    controlInactividad.detener();
    pararVision();
    sesion?.desconectar();
    sesion = null;
    publicar({ sesion: 'cerrada', hablando: false });
    avisar(
      CANALES.desconexionInactividad,
      'Cerré la sesión por inactividad. Tocá el micrófono o escribime para volver.',
    );
  },
});

const estado: EstadoOrbe = {
  sesion: 'cerrada',
  voz: vozElegida,
  observando: false,
  aprendiendo: false,
  hablando: false,
  frenado: false,
  expandido: false,
  fuente: null,
  ventana: null,
};

/** Redimensiona la ventana y avisa, en ese orden y siempre juntos. */
function expandir(abierto: boolean): void {
  if (orbe === null || orbe.isDestroyed()) return;
  expandirOrbe(orbe, abierto);
  publicar({ expandido: abierto });
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

function publicar(cambios: Partial<EstadoOrbe> = {}): void {
  Object.assign(estado, cambios);
  if (orbe && !orbe.isDestroyed()) {
    orbe.webContents.send(CANALES.estado, estado);
  }
}

function avisar(canal: string, carga?: unknown): void {
  if (orbe && !orbe.isDestroyed()) orbe.webContents.send(canal, carga);
}

// ---------------------------------------------------------------------------
// Sesión de voz (Live API, audio nativo)
// ---------------------------------------------------------------------------

function configuracion() {
  const cfg = cargarConfiguracion();
  return { motorUrl: cfg.motorUrl, claveProducto: cfg.claveProducto, usuario: cfg.usuario };
}

/**
 * Mensaje legible si falta la config del motor de voz. Devuelve null si esta
 * todo bien. Se usa al boot y al reconectar para avisar al orbe.
 */
function validarConfiguracion(): string | null {
  try {
    cargarConfiguracion();
    return null;
  } catch (e) {
    if (e instanceof FaltaMotorUrlError) return 'Falta la URL del motor de voz (QH_MOTOR_URL). Definila en tu .env antes de abrir el orbe.';
    if (e instanceof FaltaClaveProductoError) return 'Falta la clave de producto (QH_CLAVE_PRODUCTO). Definila en tu .env antes de abrir el orbe.';
    return 'Configuracion del motor de voz invalida.';
  }
}

/** El modo texto usa un modelo de texto estándar, aparte y mucho más barato. */
function configuracionTexto() {
  return {
    proyecto: process.env['GCP_PROJECT_ID'] ?? 'bubbly-stone-502214-u7',
    region: process.env['GCP_REGION'] ?? 'us-east4',
    modelo: process.env['GEMINI_TEXT_MODEL'] ?? 'gemini-2.5-flash',
  };
}

async function conectar(): Promise<void> {
  // Si falta la config, no intentamos conectar: avisamos al orbe una sola vez.
  const falta = validarConfiguracion();
  if (falta !== null) {
    avisar(CANALES.error, falta);
    return;
  }

  // Ya está lista: no hay nada que hacer. Sin esto, cada mensaje de texto o
  // cada click en el micrófono tirarían la sesión abajo y la reconectarían de
  // nuevo, perdiendo el contexto por las puras.
  if (sesion !== null && sesion.estados === 'lista') return;

  if (sesion !== null) await sesion.desconectar();

  sesion = new SesionLive({ ...configuracion(), ejecutarHerramienta: ejecutarHerramientaPedida });

  sesion.on('estado', (s) => {
    process.stdout.write(`[voz:estado] ${s}\n`);
    if (s !== 'lista') controlInactividad.detener();
    publicar({ sesion: s });
  });
  sesion.on('lista', () => {
    process.stdout.write('[voz:lista]\n');
    controlInactividad.iniciar();
    publicar({ sesion: 'lista', detalle: undefined });
  });
  sesion.on('texto', (fragmento: string) => {
    publicar({ hablando: true });
    avisar(CANALES.textoModelo, fragmento);
  });
  sesion.on('audio', (pcm: Buffer) => avisar(CANALES.audioModelo, pcm));
  sesion.on('transcripcion-usuario', (t: string) => {
    controlInactividad.registrarActividad();
    avisar(CANALES.transcripcionUsuario, t);
  });
  sesion.on('herramientas', (llamada: LlamadaHerramienta) => {
    controlInactividad.registrarActividad();
    const sesionActiva = sesion;
    void ejecutarHerramientas([llamada], navegador, serviciosHerramientas()).then((respuestas) => {
      if (sesion !== sesionActiva || sesionActiva === null) return;
      for (const r of respuestas) sesionActiva.responderHerramientas(r.id, r);
    });
  });
  sesion.on('turno-fin', () => {
    publicar({ hablando: false });
    avisar(CANALES.turnoFin);
  });
  sesion.on('interrumpido', () => {
    publicar({ hablando: false });
    avisar(CANALES.interrumpido);
  });
  sesion.on('error', (detalle: string) => {
    process.stdout.write(`[voz:error] ${detalle}\n`);
    publicar({ sesion: 'error', hablando: false, detalle });
    avisar(CANALES.error, detalle);
  });

  await sesion.conectar();
}

// ---------------------------------------------------------------------------
// Visión
// ---------------------------------------------------------------------------

/** El modo texto arma su propio prompt en cada pedido; que lea lo mismo que ve el modo voz. */
function sincronizarContextoTexto(): void {
  sesionTexto.actualizarContexto({ observando: estado.observando, ventana: estado.ventana });
}

function arrancarVision(): void {
  if (estado.observando) return;
  publicar({ observando: true });
  sincronizarContextoTexto();
}

function pararVision(): void {
  publicar({ observando: false, aprendiendo: false });
  sincronizarContextoTexto();
}

// ---------------------------------------------------------------------------
// Freno
// ---------------------------------------------------------------------------

function frenar(): void {
  controlInactividad.detener();
  pararVision();
  // El micrófono lo cierra el orbe cuando ve `frenado`: es el que lo tiene
  // abierto. Acá se corta lo que sí depende del proceso principal.
  publicar({ frenado: true, hablando: false });
  sesion?.desconectar();
  sesion = null;
  publicar({ sesion: 'cerrada' });
  sesionTexto.reiniciar();
}

function soltarFreno(): void {
  publicar({ frenado: false });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

/**
 * Ejecuta una herramienta pedida por el agente de voz, venga del orbe (IPC)
 * o de la sesion del proceso main (`SesionLive`, por RPC de LiveKit). Un solo
 * camino para los dos, asi el freno y los errores tipados valen igual.
 */
async function ejecutarHerramientaPedida(nombre: unknown, args: unknown): Promise<string> {
  const argumentos =
    args !== null && typeof args === 'object' && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  const traceId = typeof argumentos['_trace_id'] === 'string' ? argumentos['_trace_id'] : '';
  const nombreTexto = typeof nombre === 'string' ? nombre : '';
  const errorTipado = (tipo: 'ELECTRON_ERROR' | 'VALIDATION_ERROR', mensaje: string) =>
    JSON.stringify({ ok: false, tipo, tool: nombreTexto, trace_id: traceId, mensaje });

  if (estado.frenado) return errorTipado('ELECTRON_ERROR', 'El asistente esta frenado.');
  if (typeof nombre !== 'string' || !nombre.trim()) {
    return errorTipado('VALIDATION_ERROR', 'Falta el nombre de la herramienta.');
  }
  const [respuesta] = await ejecutarHerramientas(
    [{ id: randomUUID(), name: nombre, args: argumentos }],
    navegador,
    serviciosHerramientas(),
  );
  if (!respuesta) return errorTipado('ELECTRON_ERROR', 'La herramienta no produjo respuesta.');
  return 'output' in respuesta.response
    ? respuesta.response.output
    : JSON.stringify(respuesta.response.error);
}

function registrarIpc(): void {
  ipcMain.handle(CANALES.salir, () => {
    setImmediate(() => app.quit());
    return true;
  });

  ipcMain.handle(CANALES.conexionesTrader, async () => {
    // El estado "conectado" de MT5 se comprueba acá, en el pedido de la
    // interface, y no en un timer propio: así sólo se gasta cuando alguien
    // está mirando, y el cartel deja de mentir apenas se cierra el terminal.
    await conexionesTrader?.comprobarVida();
    return conexionesTrader?.actual();
  });
  ipcMain.handle(CANALES.conectarTradingViewWeb, () => conexionesTrader?.conectarTradingViewWeb());
  ipcMain.handle(CANALES.conectarTradingViewDesktop, () => conexionesTrader?.conectarTradingViewDesktop());
  ipcMain.handle(CANALES.conectarMt5, () => conexionesTrader?.conectarMt5());
  ipcMain.handle(CANALES.estadoClaveMt5, () => ({ guardada: claveMt5?.estaGuardada() ?? false }));

  // --- multi-cuentas ------------------------------------------------------
  // Cada canal contesta algo concreto y nunca lanza al renderer: un panel que
  // revienta no se puede usar para decidir plata.
  ipcMain.handle(CANALES.replicacionEstado, async () => {
    if (!panelReplicacion) return SIN_PANEL;
    try {
      return await panelReplicacion.estado();
    } catch (error) {
      return {
        ...SIN_PANEL,
        motivo: error instanceof Error ? error.message : String(error),
      };
    }
  });
  ipcMain.handle(CANALES.replicacionGuardarGrupo, async (_evento, grupo: unknown) => {
    if (!panelReplicacion || !grupo || typeof grupo !== 'object') return null;
    try {
      return await panelReplicacion.guardarGrupo(grupo as { nombre: string });
    } catch {
      return null;
    }
  });
  ipcMain.handle(CANALES.replicacionBorrarGrupo, async (_evento, grupoId: unknown) => {
    if (!panelReplicacion || typeof grupoId !== 'string') return false;
    try {
      await panelReplicacion.borrarGrupo(grupoId);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(CANALES.replicacionGuardarRegla, (_evento, datos: unknown) => {
    if (!panelReplicacion || !datos || typeof datos !== 'object') return false;
    const { clave, regla } = datos as { clave?: unknown; regla?: unknown };
    if (typeof clave !== 'string' || !clave) return false;
    if (regla !== null && (!regla || typeof regla !== 'object')) return false;
    panelReplicacion.guardarRegla(clave, (regla ?? null) as ReglaTamano | null);
    return true;
  });
  ipcMain.handle(CANALES.replicacionAutorizarLive, async (_evento, login: unknown) => {
    if (!panelReplicacion || typeof login !== 'string' || !login) {
      return { autorizada: false, motivo: 'No se indicó qué cuenta autorizar.' };
    }
    return await panelReplicacion.autorizarLive(login);
  });
  ipcMain.handle(CANALES.replicacionEjecutar, async (_evento, orden: unknown) => {
    if (!panelReplicacion || !orden || typeof orden !== 'object') return [];
    const datos = orden as Partial<OrdenReplicacion>;
    if (typeof datos.grupoId !== 'string' || typeof datos.accion !== 'string') return [];
    try {
      const resultados = await panelReplicacion.ejecutar({
        ...datos,
        v: 1,
        tipo: 'orden',
        id: panelReplicacion.siguienteId(),
        grupoId: datos.grupoId,
        origen: panelReplicacion.instancia(),
        accion: datos.accion as OrdenReplicacion['accion'],
      });
      // El número que quedó en pantalla se completa también con lo que pasó
      // después del tiempo de espera, por si alguna máquina contestó tarde.
      for (const resultado of resultados) {
        // El aviso va a la ventana del Centro de Control, que es donde vive el
        // panel: mandarlo al orbe sería gritarle a quien no está mirando.
        if (centroControl && !centroControl.isDestroyed()) {
          centroControl.webContents.send(CANALES.replicacionResultado, resultado);
        }
      }
      return resultados;
    } catch (error) {
      return [
        {
          instanciaId: panelReplicacion.instancia(),
          ok: false,
          detalle: error instanceof Error ? error.message : String(error),
        },
      ];
    }
  });
  ipcMain.handle(CANALES.guardarClaveMt5, async (_evento, clave: unknown) => {
    if (typeof clave !== 'string' || !clave.trim()) {
      return { guardada: false, motivo: 'Pegá la clave completa del MCP.' };
    }
    if (!claveMt5?.guardar(clave)) {
      return {
        guardada: false,
        motivo: 'Windows no permite cifrar la clave en este equipo, así que no se puede guardar.',
      };
    }
    // Una clave nueva puede reemplazar a la vencida: hay que probar de cero.
    mt5Mcp?.reintentar();
    await conexionesTrader?.conectarMt5();
    return { guardada: true };
  });

  ipcMain.handle('orbe:token-motor', async (_evento, voz: unknown) => {
    const motorUrl = motorLocal ? motorLocal.url : __QH_MOTOR_URL__;
    if (!motorUrl || !__QH_CLAVE_PRODUCTO__) {
      throw new Error('El instalador no tiene incorporada la conexion con el motor remoto.');
    }
    if (motorLocal) {
      motorLocal.reiniciarSiCayo();
      const estado = await motorLocal.esperarListo(30_000);
      if (estado.fase !== 'listo') throw new Error(mensajeMotorNoListo(estado));
    }
    const vozRemota =
      typeof voz === 'string' && (VOCES_DISPONIBLES as readonly string[]).includes(voz)
        ? voz
        : 'marin';
    const respuesta = await fetch(`${motorUrl.replace(/\/$/, '')}/api/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Clave-Producto': __QH_CLAVE_PRODUCTO__,
      },
      body: JSON.stringify({
        // Con agente propio, la memoria es de quien usa esta PC: el usuario
        // compilado en el instalador sería el mismo para todos los que lo usen.
        usuario: motorLocal ? nombreTrader || usuarioDelEquipo() : __QH_USUARIO__ || 'usuario',
        // Nivel 1 = pipeline (Groq STT+LLM + Fish TTS). El nivel 3 (openai)
        // revienta con MotorNoDisponible porque el servidor no tiene
        // OPENAI_API_KEY ni AZURE_OPENAI_ENDPOINT: la sesion moria al
        // arrancar y el asistente no contestaba. En pipeline la voz del
        // cuerpo la ignora el backend (su voz es la clonada del tenant).
        nivel: 1,
        voz: vozRemota,
        cliente: 'asistente_quantum_escritorio',
      }),
    });
    const datos = (await respuesta.json().catch(() => ({}))) as {
      token?: string;
      url?: string;
      error?: string;
    };
    if (!respuesta.ok || !datos.token || !datos.url) {
      throw new Error(datos.error || `El motor respondio ${respuesta.status}.`);
    }
    return { token: datos.token, url: datos.url };
  });

  ipcMain.handle(CANALES.herramienta, (_evento, nombre: unknown, args: unknown) =>
    ejecutarHerramientaPedida(nombre, args),
  );

  // Este canal sólo lo pide el orbe al prender el micrófono: conecta (o
  // reusa) la sesión de voz y siempre saluda, haya hecho falta reconectar o
  // no. Es la única manera de garantizar el saludo en cada mic-on: si sólo
  // saludara al conectar de cero, prender-apagar-prender se quedaría mudo la
  // segunda vez porque la sesión ya estaba lista.
  ipcMain.handle(CANALES.conectar, async () => {
    if (estado.frenado) soltarFreno();
    await conectar();
    process.stdout.write(`[voz:conectar] lista=${sesion?.estados === 'lista'} estado=${sesion?.estados ?? 'null'}\n`);
    if (sesion?.estados === 'lista') sesion.enviarTexto(saludoVoz(vozElegida));
    return estado;
  });

  ipcMain.handle(CANALES.desconectar, () => {
    controlInactividad.detener();
    sesion?.desconectar();
    sesion = null;
    pararVision();
    publicar({ sesion: 'cerrada' });
    return estado;
  });

  // El audio del micrófono llega crudo y seguido: `on` y no `handle`, porque
  // no hay nada que contestar y un round-trip por cada pedacito de voz sería
  // latencia regalada.
  let avisoAudioSinSesion = 0;
  ipcMain.on(CANALES.audio, (_evento, pcm: ArrayBuffer) => {
    if (estado.frenado) return;
    if (sesion?.estados !== 'lista' && Date.now() - avisoAudioSinSesion > 2000) {
      avisoAudioSinSesion = Date.now();
      process.stdout.write(`[voz:audio-descartado] sesion=${sesion === null ? 'null' : sesion.estados}\n`);
    }
    sesion?.enviarAudio(Buffer.from(pcm));
  });

  // El texto siempre está disponible: no hay conexión que mantener viva acá,
  // sólo un pedido HTTP con el historial completo. Si la visión está
  // prendida, se le adjunta el cuadro actual para que conteste sobre lo que
  // se ve, igual que en modo voz.
  ipcMain.handle(CANALES.texto, async (_evento, texto: unknown) => {
    if (typeof texto !== 'string' || !texto.trim() || estado.frenado) return false;
    // El renderer envia el texto por el topic oficial `lk.chat`. Este handler
    // queda por compatibilidad con un preload anterior, pero no llama Vertex
    // ni intenta obtener credenciales locales.
    return true;
  });

  ipcMain.handle(CANALES.listarFuentes, async () => listSources());

  ipcMain.handle(CANALES.elegirFuente, (_evento, id: unknown, nombre: unknown) => {
    if (typeof id !== 'string' || !id) return estado;
    capturador.select(id);
    publicar({ fuente: id, ventana: typeof nombre === 'string' ? nombre : estado.ventana });
    sincronizarContextoTexto();
    return estado;
  });

  ipcMain.handle(CANALES.elegirVoz, (_evento, voz: unknown) => {
    if (typeof voz !== 'string' || !(VOCES_DISPONIBLES as readonly string[]).includes(voz)) return estado;
    vozElegida = voz as VozDisponible;
    publicar({ voz: vozElegida });
    // La voz se fija al conectar: si había una sesión de voz abierta, se
    // cierra para que el próximo mic-on reconecte ya con la voz nueva.
    sesion?.desconectar();
    sesion = null;
    publicar({ sesion: 'cerrada' });
    return estado;
  });

  // Una sesión de voz descartable, sólo para que se escuche antes de elegir:
  // conecta, dice una frase cortita con esa voz, y se cierra sola.
  ipcMain.handle(CANALES.probarVoz, async (_evento, voz: unknown) => {
    if (typeof voz !== 'string' || !(VOCES_DISPONIBLES as readonly string[]).includes(voz)) return false;
    const vozPedida = voz as VozDisponible;

    sesionPrevia?.desconectar();
    sesionPrevia = new SesionLive(configuracion());
    const previa = sesionPrevia;

    previa.on('audio', (pcm: Buffer) => {
      publicar({ hablando: true });
      avisar(CANALES.audioModelo, pcm);
    });
    const terminar = () => {
      publicar({ hablando: false });
      avisar(CANALES.turnoFin);
      if (sesionPrevia === previa) sesionPrevia = null;
      void previa.desconectar();
    };
    previa.on('turno-fin', terminar);
    previa.on('error', terminar);

    await previa.conectar();
    if (previa.estados === 'lista') previa.enviarTexto(saludoVoz(vozPedida));
    else terminar();
    return true;
  });

  ipcMain.handle(CANALES.vision, (_evento, encendida: unknown) => {
    if (typeof encendida !== 'boolean') return estado;
    if (encendida) arrancarVision();
    else pararVision();
    return estado;
  });

  ipcMain.handle(CANALES.modoAprendizaje, (_evento, activo: unknown) => {
    if (typeof activo !== 'boolean') return estado;
    if (activo && !estado.observando) return estado;
    publicar({ aprendiendo: activo });
    return estado;
  });

  ipcMain.handle(CANALES.expandir, (_evento, abierto: unknown) => {
    if (typeof abierto !== 'boolean') return estado.expandido;
    expandir(abierto);
    return estado.expandido;
  });

  ipcMain.handle(CANALES.posicionOrbe, () =>
    orbe && !orbe.isDestroyed() ? orbe.getBounds() : null,
  );

  ipcMain.on(CANALES.moverOrbe, (_evento, x: unknown, y: unknown) => {
    if (!orbe || orbe.isDestroyed()) return;
    if (typeof x !== 'number' || typeof y !== 'number') return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    moverOrbeA(orbe, x, y);
  });

  ipcMain.handle(CANALES.frenar, (_evento, activar: unknown) => {
    if (activar === false) soltarFreno();
    else frenar();
    return estado;
  });

  // Auto-updater: verificación manual y reinstalar
  ipcMain.handle('actualizacion:verificar', async () => {
    try {
      const resultado = await autoUpdater.checkForUpdates();
      return { disponible: !!resultado?.updateInfo };
    } catch (e) {
      return { error: String(e) };
    }
  });

  ipcMain.handle('actualizacion:instalar', () => {
    autoUpdater.quitAndInstall(false, true);
    return { ok: true };
  });

  // El micrófono se pide desde el renderer; sin esto Electron lo niega en
  // silencio y el orbe se queda mudo sin explicación.
  ipcMain.handle('orbe:estado-actual', () => estado);

  // Centro de Control
  ipcMain.handle(CANALES.abrirCentroControl, () => {
    if (centroControl && !centroControl.isDestroyed()) {
      centroControl.focus();
      return;
    }
    centroControl = crearCentroControl();
  });

  ipcMain.handle(CANALES.centroMemoria, async (_evento, consulta: unknown) => {
    if (!memoriaTrader) return { entradas: [] };
    const limite = typeof consulta === 'object' && consulta !== null && 'limite' in consulta
      ? Number((consulta as Record<string, unknown>).limite) || 50
      : 50;
    const entradas = await memoriaTrader.buscar('', limite);
    return { entradas };
  });

  ipcMain.handle(CANALES.centroEventos, async () => {
    if (!eventosTrader) return { eventos: [] };
    const eventosLista = await eventosTrader.leerTodos();
    return { eventos: eventosLista.slice(-100) };
  });

  ipcMain.handle(CANALES.centroPerfil, async () => ({
    enUso: nombreTrader,
    guardado: perfilTrader?.leer()?.nombre ?? null,
    estrategiaActiva: servicioTrader ? await servicioTrader.estrategiaActiva() : null,
  }));
  ipcMain.handle(CANALES.centroPerfilGuardar, (_evento, nombre: unknown) => {
    try {
      const datos = perfilTrader!.guardar(String(nombre ?? ''));
      return { ok: true, mensaje: `Perfil ${datos.nombre} guardado. Se aplica al reiniciar la app.` };
    } catch (error) {
      return { ok: false, mensaje: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(CANALES.centroEstado, async () => {
    const conexiones = conexionesTrader?.actual() ?? null;
    return { conexiones, modo: servicioTrader ? 'disponible' : 'no_disponible' };
  });

  // La bitácora se lee desde acá mismo, sin pasar por el modelo: los números
  // salen del historial real de MT5 en el momento. Si MT5 no contesta el
  // error vuelve como `{ error }` — el panel debe decir "MT5 no conectado" y
  // nunca "sin operaciones", que es un fallo tapado que se ve igual que un
  // sistema sano.
  ipcMain.handle(CANALES.centroBitacora, async (_evento, consulta: unknown) => {
    if (!servicioTrader) return { error: 'El servicio Trader no esta disponible.' };
    const c = (typeof consulta === 'object' && consulta !== null
      ? consulta
      : {}) as Record<string, unknown>;
    const args: Record<string, unknown> = { accion: String(c['accion'] ?? 'resumen') };
    if (c['fecha']) args['fecha'] = String(c['fecha']);
    if (c['dias'] !== undefined) args['dias'] = c['dias'];
    try {
      return await servicioTrader.bitacoraLeer(args);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Los bots desde el panel: el mismo servicio que usa el asistente, con los
  // mismos carteles de confirmación.
  ipcMain.handle(CANALES.centroBots, async (_evento, pedido: unknown) => {
    const bots = botsMt5;
    if (!bots) return { error: 'El servicio de bots no está disponible.' };
    const p = (typeof pedido === 'object' && pedido !== null ? pedido : {}) as Record<string, unknown>;
    const args = { nombre: p['nombre'], simbolo: p['simbolo'], temporalidad: p['temporalidad'] };
    try {
      switch (p['accion']) {
        case 'estado': return await bots.panel();
        case 'probar': return await bots.probar({ nombre: args.nombre });
        case 'operar': return await bots.operar({ nombre: args.nombre });
        case 'detener': return await bots.detener({ nombre: args.nombre });
        case 'cargar': {
          const { canceled, filePaths } = await dialog.showOpenDialog({
            title: 'Elegir un EA de MetaTrader 5',
            filters: [{ name: 'Código de EA', extensions: ['mq5'] }],
            properties: ['openFile'],
          });
          return canceled ? {} : await bots.cargar({ ...args, archivo: filePaths[0] });
        }
        default: return { error: 'Acción desconocida.' };
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Escritura desde el panel. Mismo servicio y misma validación que cuando
  // anota el asistente: una sola puerta, para que lo que anota uno no pise lo
  // del otro (los errores se acumulan).
  ipcMain.handle(CANALES.centroBitacoraAnotar, async (_evento, anotacion: unknown) => {
    if (!servicioTrader) return { error: 'El servicio Trader no esta disponible.' };
    const a = (typeof anotacion === 'object' && anotacion !== null
      ? anotacion
      : {}) as Record<string, unknown>;
    if (!a['fecha']) return { error: 'Falta la fecha del día (AAAA-MM-DD).' };
    try {
      return await servicioTrader.bitacoraAnotar({
        fecha: String(a['fecha']),
        ...(a['nota'] !== undefined ? { nota: String(a['nota']) } : {}),
        ...(a['psicologia'] !== undefined ? { psicologia: String(a['psicologia']) } : {}),
        ...(Array.isArray(a['errores']) ? { errores: a['errores'] } : {}),
        ...(typeof a['planRespetado'] === 'boolean' ? { planRespetado: a['planRespetado'] } : {}),
      });
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

function crearBandeja(): void {
  bandeja = new Tray(nativeImage.createEmpty());
  bandeja.setToolTip('Quantum Asistente Trader');
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Mostrar', click: () => orbe?.show() },
      { type: 'separator' },
      { label: `Frenar (${ATAJO_FRENO})`, click: () => frenar() },
      { type: 'separator' },
      { label: 'Salir', click: () => app.quit() },
    ]),
  );
}

app.whenReady().then(() => {
  // Instrumentacion, no bloquea el arranque: si falla, se loguea y listo.
  void generarDiagnosticoTradingView().catch((error) => {
    console.error('[diagnostico-tradingview]', error instanceof Error ? error.message : error);
  });

  const modoConfigurado = process.env['QH_TRADING_MODE']?.trim() || __QH_TRADING_MODE__;
  const modo = (modoConfigurado === 'real' ? 'real' : 'paper') as ModoTrading;
  // Un solo nombre de trader para todo (memoria local, estrategias, límites,
  // bitácora y la memoria del agente): ver `trader/perfil-trader.ts`.
  perfilTrader = new PerfilTrader(join(app.getPath('userData'), 'perfil-trader.json'));
  const nombreAnterior = process.env['QH_USUARIO']?.trim() || __QH_USUARIO__ || 'usuario';
  const usuario = nombreDelTrader(perfilTrader.leer(), process.env, () => os.userInfo().username);
  nombreTrader = usuario;
  try {
    copiarDatosDelNombreAnterior(
      ['memoria-trader', 'eventos-trader', 'bitacora-trader'].map((c) => join(app.getPath('userData'), c)),
      nombreAnterior,
      usuario,
      nombreSeguro,
    );
  } catch (error) {
    console.error('[perfil-trader] no se pudo copiar lo del nombre anterior:', error instanceof Error ? error.message : error);
  }
  memoriaTrader = new MemoriaTrader(join(app.getPath('userData'), 'memoria-trader'), usuario);
  eventosTrader = new EventosTrader(join(app.getPath('userData'), 'eventos-trader'), usuario);
  const mcp = new ClienteMcpTrader({
    url: process.env['QH_TRADER_MCP_URL']?.trim() || __QH_TRADER_MCP_URL__ || '',
    token: process.env['QH_TRADER_MCP_TOKEN']?.trim() || undefined,
  });
  const ejecutableMt5 = app.isPackaged
    ? join(process.resourcesPath, 'mt5-bridge', 'quantum-mt5-bridge.exe')
    : join(app.getAppPath(), '..', 'mt5-bridge', 'dist', 'quantum-mt5-bridge.exe');
  mt5Local = new Mt5Local({ ejecutable: ejecutableMt5 });
  // La Clave API del MCP de MT5 vive cifrada con DPAPI: sólo puede leerla este
  // usuario de Windows, y si el SO no sabe cifrar no se guarda nada.
  claveMt5 = new ClaveMt5(join(app.getPath('userData'), 'clave-mcp-mt5.bin'), safeStorage);
  mt5Mcp = new Mt5Mcp(claveMt5);
  // La bitácora guarda lo que MT5 le va devolviendo: cada consulta actualiza el
  // diario local y, con el terminal caído, se sirve lo guardado con su sello.
  // Así el calendario existe aunque MT5 esté cerrado, que es un diario.
  const bitacoraTrader = new BitacoraTrader(
    join(app.getPath('userData'), 'bitacora-trader'),
    usuario,
    (desde, hasta) =>
      mt5Mcp!.llamar('get_trading_history_positions', {
        datetime_from: desde,
        datetime_to: hasta,
        limit: 5000,
      }),
    // De la misma llamada salen la identidad de la cuenta (para no mezclar en
    // un calendario dos cuentas distintas) y el saldo, contra el que el panel
    // muestra el % que representa cada día.
    async () => {
      const info = await mt5Mcp!.llamar('get_trading_account_info', {});
      const base = info && typeof info === 'object' ? (info as Record<string, unknown>) : {};
      const login = base['login'] ?? base['cuenta'] ?? conexionesTrader?.actual().mt5.cuentaActiva;
      return { ...base, ...(login ? { login } : {}) };
    },
    (desde, hasta) => mt5Local!.costos(desde, hasta),
  );
  const almacenLimites = new AlmacenLimites(
    join(app.getPath('userData'), 'memoria-trader', `limites-${nombreSeguro(usuario)}.json`),
    // Congelamientos y saldos de referencia van con la cuenta, no con el perfil.
    join(app.getPath('userData'), 'memoria-trader', 'limites-cuentas.json'),
  );
  servicioTrader = new ServicioTrader(mcp, memoriaTrader, modo, tradingViewDesktop, mt5Local, navegador, eventosTrader, mt5Mcp, bitacoraTrader, almacenLimites, usuario);
  conexionesTrader = new ConexionesTrader({ navegador, mt5Local, mt5Mcp });
  // Filtro de noticias: apagado hasta que la persona lo prende. Al abrir se
  // vuelve a dejar la configuración donde la leen los EAs.
  filtroNoticias = new FiltroNoticias({
    rutaConfig: join(app.getPath('userData'), 'filtro-noticias.json'),
    rutaConfigEa: join(app.getPath('appData'), 'MetaQuotes', 'Terminal', 'Common', 'Files', 'QuantumTrader', 'noticias.cfg'),
    mt5: mt5Mcp,
  });
  void filtroNoticias.publicarEnMt5().catch((error) => {
    console.error('[filtro-noticias] no pude dejar la configuración para los EAs:', error instanceof Error ? error.message : error);
  });
  const conexiones = conexionesTrader;
  botsMt5 = new BotsMt5({
    puente: mt5Local,
    conectar: async () => {
      const { mt5 } = await conexiones.conectarMt5();
      return { conectado: mt5.estado === 'conectado', detalle: mt5.detalle };
    },
    rutaTerminal: () => conexiones.rutaTerminalMt5(),
    carpetaDatos: join(app.getPath('appData'), 'MetaQuotes', 'Terminal'),
    verificarBot: (bot) => servicioTrader!.violacionesParaBot(bot),
    // El cartel sale al frente, atado a una ventana de la app, con aviso de
    // Windows: detrás de MetaTrader parecía que la prueba tardaba (20/12/2026).
    confirmar: (pedido) =>
      confirmarVisible(
        {
          ventanas: () => [centroControl, orbe],
          mostrar: (padre, opciones) =>
            padre ? dialog.showMessageBox(padre as BrowserWindow, opciones) : dialog.showMessageBox(opciones),
          avisar: (titulo, cuerpo) => {
            if (Notification.isSupported()) new Notification({ title: titulo, body: cuerpo }).show();
          },
        },
        pedido,
      ),
  });

  // Cuando se cierra una operación, el orbe se lo cuenta al agente y él
  // pregunta lo mínimo (setup, cómo se sintió) para anotarlo en la bitácora.
  // Sólo con MT5 ya conectado: `disponible()` no lanza el terminal.
  const fechaCorta = (d: Date): string => d.toISOString().slice(0, 10);
  vigiaCierres = new VigiaCierres(
    async () => {
      if (!mt5Mcp || !(await mt5Mcp.disponible())) return null;
      const ahora = Date.now();
      return normalizarHistorial(
        await mt5Mcp.llamar('get_trading_history_positions', {
          datetime_from: `${fechaCorta(new Date(ahora - 2 * 86_400_000))}T00:00:00`,
          datetime_to: `${fechaCorta(new Date(ahora + 86_400_000))}T23:59:59`,
          limit: 500,
        }),
      );
    },
    (cierres) => avisar(CANALES.operacionCerrada, cierres),
  );
  vigiaCierres.iniciar();

  // El instalador trae el motor en resources/; en desarrollo se prueba
  // apuntando QH_MOTOR_LOCAL_DIR a apps/desktop/motor-empaquetado. Se arranca
  // ya, no al tocar el orbe: la primera vez instala y conviene ganar tiempo.
  const raizMotor = app.isPackaged ? process.resourcesPath : process.env['QH_MOTOR_LOCAL_DIR']?.trim();
  if (raizMotor && existsSync(join(raizMotor, 'motor-voz', 'pyproject.toml'))) {
    motorLocal = new MotorLocal({
      directorio: join(raizMotor, 'motor-voz'),
      uv: join(raizMotor, 'uv', 'uv.exe'),
      datos: join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'QuantumTrader', 'motor-voz'),
    });
    void motorLocal.iniciar().then(() => {
      const estado = motorLocal?.estadoActual();
      console.log('[motor-local]', estado?.fase === 'error' ? estado.motivo : estado?.fase);
      if (estado?.fase === 'error') {
        void avisosRef?.enviar('Quantum Trader: el motor no arrancó', estado.motivo.slice(0, 300));
      }
    });
  }

  // El pasillo multi-cuentas sólo existe si hay motor y clave compilados.
  // Sin eso la sección lo dice y no manda nada a ningún lado: nunca finge
  // que hay un grupo conectado cuando no lo hay.
  let cfgPanel: { motorUrl: string; claveProducto: string; usuario: string } | null = null;
  try {
    cfgPanel = cargarConfiguracion();
  } catch {
    cfgPanel = null;
  }
  const instanciaId = os.hostname().trim() || 'equipo';
  panelReplicacion = new PanelReplicacion({
    motorUrl: cfgPanel?.motorUrl ?? '',
    claveProducto: cfgPanel?.claveProducto ?? '',
    usuario: cfgPanel?.usuario ?? usuario,
    nombre: instanciaId,
    instanciaId,
    puenteUrl: mt5Local.url,
    puenteClave: mt5Local.clave,
    rutaReglas: join(app.getPath('userData'), 'reglas-replicacion.json'),
    verificarOrden: (orden) => servicioTrader!.violacionesParaOrden(orden),
  });
  panelReplicacion.arrancar();

  // El guardián de la cuenta: corre acá, fuera del modelo, y ninguna
  // herramienta lo apaga. Usa los límites de la estrategia activa.
  const botsParaGuardian = botsMt5;
  // Avisos al celular (Telegram y/o WhatsApp). Claves en variables de entorno
  // o en %LOCALAPPDATA%\QuantumTrader\avisos.json; sin claves no manda nada.
  const avisosCelular = new Avisos(
    leerConfigAvisos(process.env, join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'QuantumTrader', 'avisos.json')),
  );
  avisosRef = avisosCelular;
  console.log('[avisos]', avisosCelular.activo ? 'activos' : 'sin canales configurados');
  if (avisosCelular.activo && process.env['QH_AVISOS_PRUEBA'] === '1') {
    void avisosCelular.enviar('Quantum Trader', 'Prueba de avisos: si te llegó esto, el canal anda.').then((r) => {
      console.log('[avisos] prueba', JSON.stringify(r));
    });
  }
  guardianCuenta = new GuardianCuenta({
    almacen: almacenLimites,
    memoria: memoriaTrader,
    puente: mt5Local,
    ...(botsParaGuardian ? { detenerBots: async () => { await botsParaGuardian.detenerTodos(); } } : {}),
    sinProteccion: ({ cuenta, posiciones }) => {
      const lista = posiciones.map((p) => `${p.ticket} ${p.simbolo} (falta ${p.falta})`).join('; ');
      console.warn(`[guardian-cuenta] cuenta ${cuenta}: posiciones sin protección en el bróker: ${lista}`);
      void avisosCelular.enviar(`Cuenta ${cuenta}: posición sin protección`, `Abierta sin SL o TP en el bróker: ${lista}.`);
    },
    avisar: ({ cuenta, motivo, cerradas, fallidas }) => {
      console.warn(`[guardian-cuenta] cuenta ${cuenta}: ${motivo} Cerradas ${cerradas}.${fallidas.length ? ` Sin cerrar: ${fallidas.join('; ')}` : ''}`);
      void eventosTrader?.registrar('GUARDIAN_FRENO', { cuenta, motivo, cerradas, fallidas }).catch(() => {});
      void avisosCelular.enviar(
        `Guardián: cuenta ${cuenta} frenada`,
        `${motivo} Cerré ${cerradas} posiciones.${fallidas.length ? ` NO pude cerrar: ${fallidas.join('; ')}. Revisá MT5 ya.` : ''}`,
      );
    },
  });
  guardianCuenta.iniciar();

  // Supervisor de exposición entre cuentas (etapa 3). Sin topes configurados
  // en supervisor.json o QH_SUPERVISOR_* no hace nada.
  const carpetaQt = join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'QuantumTrader');
  const configSupervisor = leerConfigSupervisor(process.env, join(carpetaQt, 'supervisor.json'), join(carpetaQt, 'exposicion'));
  supervisorRiesgo = new SupervisorRiesgo({
    config: configSupervisor,
    libro: new LibroExposicion(configSupervisor.carpeta),
    foto: fotoDesdePuente(mt5Local),
    ...(botsParaGuardian ? { detenerBots: async () => { await botsParaGuardian.detenerTodos(); } } : {}),
    avisar: (titulo, texto) => {
      console.warn(`[supervisor-riesgo] ${texto}`);
      void eventosTrader?.registrar('SUPERVISOR_TOPE', { texto }).catch(() => {});
      void avisosCelular.enviar(titulo, texto);
    },
  });
  console.log('[supervisor-riesgo]', supervisorRiesgo.activo ? `activo, carpeta ${configSupervisor.carpeta}` : 'sin topes configurados');
  if (supervisorRiesgo.activo) {
    servicioTrader?.usarSupervisor(supervisorRiesgo);
    supervisorRiesgo.iniciar();
  }

  // Corte por desvío: pausa un EA en demo que se aleja de su backtest. Nunca
  // abre ni cierra órdenes; en cuentas reales sólo si la persona lo prende en
  // corte-desvio.json (cuentasReales) o con QH_CORTE_DESVIO_REALES=1.
  if (botsMt5) {
    const carpetaQuantum = join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'QuantumTrader');
    corteDesvio = new CorteDesvio({
      bots: botsMt5,
      puente: mt5Local,
      config: leerConfigCorte(process.env, join(carpetaQuantum, 'corte-desvio.json')),
      archivoRegistro: join(carpetaQuantum, 'corte-desvio.jsonl'),
      avisar: (titulo, cuerpo) => void avisosCelular.enviar(titulo, cuerpo),
    });
    corteDesvio.iniciar();
  }

  registrarIpc();
  orbe = crearOrbe();

  // getDisplayMedia lo dispara LiveKit al compartir pantalla. La fuente no la
  // decide el modelo: debe coincidir con la ventana que el usuario eligio en
  // el panel del asistente.
  orbe.webContents.session.setDisplayMediaRequestHandler(async (_pedido, responder) => {
    const fuenteId = capturador.selectedSource;
    if (!fuenteId) {
      responder({});
      return;
    }
    const fuentes = await desktopCapturer.getSources({ types: ['window', 'screen'] });
    const fuente = fuentes.find((candidata) => candidata.id === fuenteId);
    responder(fuente ? { video: fuente } : {});
  });
  crearBandeja();

  // El freno responde aunque la sesión esté caída: lo registra Electron y no
  // depende de que haya conexión con el modelo.
  globalShortcut.register(ATAJO_FRENO, () => frenar());

  const dirCaptura = process.env['QH_SNAPSHOT_DIR'];
  if (dirCaptura) orbe.once('ready-to-show', () => void fotografiar(dirCaptura));

  orbe.webContents.session.setPermissionRequestHandler((_wc, permiso, conceder) => {
    // El orbe necesita el micrófono y nada más. Cualquier otro permiso —
    // cámara, ubicación, notificaciones— se niega sin preguntar.
    //
    // `media` cubre micrófono y cámara juntos, así que el filtro fino va en
    // el `getUserMedia` del renderer, que sólo pide audio.
    conceder(permiso === 'media' || permiso === 'display-capture');
  });
});

/**
 * Capturas de regresión de la interfaz. Se activa con `QH_SNAPSHOT_DIR`.
 *
 * Existe porque el orbe es una ventana transparente y siempre encima:
 * `PrintWindow` y las capturas de escritorio del sistema devuelven negro con
 * composición por GPU. La única forma de ver lo que renderiza es pedírselo a
 * Electron.
 */
async function fotografiar(dir: string): Promise<void> {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

  mkdirSync(dir, { recursive: true });
  const informe: string[] = [];

  const tirar = async (nombre: string) => {
    if (orbe === null || orbe.isDestroyed()) return;
    const imagen = await orbe.webContents.capturePage();
    if (imagen.isEmpty()) {
      informe.push(`${nombre}: captura vacía`);
      return;
    }
    writeFileSync(join(dir, `${nombre}.png`), imagen.toPNG());
    const t = imagen.getSize();
    informe.push(`${nombre}: ${t.width}x${t.height}`);
  };

  await esperar(1500);
  await tirar('orbe-colapsado');

  expandir(true);
  await esperar(1200);

  const fuentes = await listSources();
  const elegida = fuentes[0];
  if (elegida !== undefined) {
    capturador.select(elegida.source_id);
    publicar({ fuente: elegida.source_id, ventana: elegida.name });
    informe.push(`fuente: ${elegida.name}`);
  }

  // La foto de la interfaz va ANTES de conectar y no depende de que la
  // conexion salga bien. Si `conectar()` falla --credenciales vencidas, motor
  // caido-- la excepcion se comia toda la corrida y quedaba unicamente
  // `orbe-colapsado`, que es justo la que no sirve para revisar el panel.
  await tirar('orbe-abierto');

  try {
    await conectar();
    await esperar(2500);
    await tirar('orbe-conectado');
  } catch (error) {
    informe.push(`conectar: ${error instanceof Error ? error.message : String(error)}`);
  }

  // Con el ojo prendido: es lo único que prueba que el bucle de visión llega
  // hasta el modelo. Sin esto, la captura sólo demuestra que la ventana pinta.
  arrancarVision();
  await esperar(3000);

  sesion?.enviarTexto('Mirá mi pantalla y decime en una frase qué aplicación estoy usando.');
  await esperar(11_000);
  await tirar('orbe-conversando');
  informe.push(`cuadros enviados: ${estado.observando ? 'sí' : 'no'}`);

  informe.push(`sesión: ${estado.sesion}`);
  writeFileSync(join(dir, 'informe.txt'), `${informe.join('\n')}\n`, 'utf8');
  process.stdout.write(`[captura]\n${informe.join('\n')}\n`);
  app.quit();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  controlInactividad.detener();
  pararVision();
  sesion?.desconectar();
  bandeja?.destroy();
  navegador.cerrar();
  guardianCuenta?.detener();
  supervisorRiesgo?.detener();
  corteDesvio?.detener();
  tradingViewDesktop.cerrar();
  panelReplicacion?.detener();
  vigiaCierres?.detener();
  mt5Local?.cerrar();
  motorLocal?.detener();
});
