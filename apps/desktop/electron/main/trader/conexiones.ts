import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import type { ConexionTrader, EstadoConexionesTrader } from '../../canales.js';
import type { NavegadorQuantum } from '../navegador.js';
import type { Mt5Local } from './mt5-local.js';
import type { Mt5Mcp } from './mt5-mcp.js';
import type { PareoMcp } from '../../canales.js';
import { buscarTerminalesMt5, esRutaDeActualizacion } from './buscar-terminales-mt5.js';
import { ARGUMENTOS_CDP, asegurarCopiaLocal, carpetaCopiaLocal, motivoDeSalida, ubicacionPaqueteTradingView } from './tradingview-copia-local.js';

const ejecutarArchivo = promisify(execFile);
const CHART_POR_DEFECTO = 'https://www.tradingview.com/chart/';

type Dependencias = {
  navegador: NavegadorQuantum;
  fetchImpl?: typeof fetch;
  iniciarProceso?: (archivo: string, args: string[]) => Pick<ChildProcess, 'exitCode'> | void;
  listarProcesos?: () => Promise<string>;
  detectarTerminalMt5?: () => Promise<string | null>;
  buscarTerminalesMt5Instalados?: () => Promise<string[]>;
  candidatosTradingView?: string[];
  buscarCandidatosStore?: () => Promise<string[]>;
  prepararEjecutableTradingView?: (ruta: string) => Promise<string>;
  mt5BridgeUrl?: string;
  mt5Local?: Mt5Local;
  mt5Mcp?: Mt5Mcp;
  /** Inyectable para tests: nunca abre un WebSocket real por defecto en la suite. */
  abrirGraficoPorDefecto?: (fetchImpl: typeof fetch) => Promise<boolean>;
};

/**
 * Un lanzamiento fresco de TradingView Desktop (copia local sin perfil de
 * usuario persistido) aterriza en una "Nueva pestaña" vacia, sin ningun
 * chart -- `cdpDisponible()` nunca da true por su cuenta. Sin esto, conectar
 * por primera vez (o despues de borrar datos locales) se queda pidiendo
 * "cerralo y volve a intentar" en un loop que nunca se resuelve solo.
 * Verificado en vivo el 2026-08-17.
 */
async function abrirGraficoPorDefectoReal(fetchImpl: typeof fetch): Promise<boolean> {
  let objetivos: Array<{ url?: string; webSocketDebuggerUrl?: string }>;
  try {
    const respuesta = await fetchImpl('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(1500) });
    if (!respuesta.ok) return false;
    objetivos = (await respuesta.json()) as Array<{ url?: string; webSocketDebuggerUrl?: string }>;
  } catch {
    return false;
  }
  const nuevaPestana = objetivos.find((o) => /new-tab[/\\]index\.html/i.test(o.url ?? ''));
  if (!nuevaPestana?.webSocketDebuggerUrl) return false;

  return new Promise<boolean>((resolver) => {
    let resuelto = false;
    const terminar = (valor: boolean) => {
      if (resuelto) return;
      resuelto = true;
      resolver(valor);
      socket.close();
    };
    const socket = new WebSocket(nuevaPestana.webSocketDebuggerUrl as string);
    const tiempoLimite = setTimeout(() => terminar(false), 4000);
    let id = 0;
    socket.once('open', () => {
      socket.send(JSON.stringify({ id: ++id, method: 'Page.enable', params: {} }));
      socket.send(JSON.stringify({
        id: ++id,
        method: 'Page.navigate',
        params: { url: CHART_POR_DEFECTO },
      }));
    });
    socket.on('message', (datos) => {
      const mensaje = JSON.parse(String(datos)) as { id?: number; result?: { frameId?: string } };
      if (mensaje.id === 2) {
        clearTimeout(tiempoLimite);
        terminar(Boolean(mensaje.result));
      }
    });
    socket.once('error', () => { clearTimeout(tiempoLimite); terminar(false); });
  });
}

type ObjetivoCdp = { type?: string; url?: string };

function conexion(titulo: string): ConexionTrader {
  return { estado: 'desconectado', titulo, detalle: 'Todavía no conectado.' };
}

function candidatosPorDefecto(): string[] {
  const local = process.env['LOCALAPPDATA'] ?? '';
  const programas = process.env['ProgramFiles'] ?? '';
  return [
    join(local, 'TradingView', 'TradingView.exe'),
    join(local, 'Programs', 'TradingView', 'TradingView.exe'),
    join(programas, 'TradingView', 'TradingView.exe'),
  ].filter(Boolean);
}

async function buscarCandidatosMicrosoftStore(): Promise<string[]> {
  const candidatos: string[] = [];
  try {
    const { stdout } = await ejecutarArchivo('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      '(Get-AppxPackage -Name "*TradingView*").InstallLocation',
    ]);
    const rutas = stdout
      .split(/\r?\n/)
      .map((r) => r.trim())
      .filter(Boolean);
    for (const ruta of rutas) {
      candidatos.push(join(ruta, 'TradingView.exe'));
    }
  } catch {}
  return candidatos;
}

function esAppMicrosoftStore(ruta: string): boolean {
  return ruta.includes('\\WindowsApps\\');
}

/**
 * Un MSIX ignora los argumentos por AppsFolder, así que para la app de la Store
 * devolvemos una copia ejecutable hecha fuera de WindowsApps.
 * Ver tradingview-copia-local.ts.
 */
async function prepararEjecutableTradingView(ruta: string): Promise<string> {
  if (!esAppMicrosoftStore(ruta)) return ruta;
  const paquete = await ubicacionPaqueteTradingView()
    ?? ruta.replace(/\\TradingView\.exe$/i, '');
  return asegurarCopiaLocal(paquete);
}

function logTradingView(): string {
  return join(dirname(carpetaCopiaLocal()), 'tradingview.log');
}

/** Lanza suelto, con la salida a un archivo: así se sabe por qué se cerró. */
function iniciarSuelto(archivo: string, args: string[]): ChildProcess {
  const log = logTradingView();
  mkdirSync(dirname(log), { recursive: true });
  const salida = openSync(log, 'w');
  try {
    const proceso = spawn(archivo, args, { detached: true, stdio: ['ignore', salida, salida] });
    // Sin oyente, un 'error' de spawn congela la app entera (CLAUDE.md, trampa 7).
    proceso.on('error', (error) => appendFileSync(log, `${error.message}\n`));
    proceso.unref();
    return proceso;
  } finally {
    closeSync(salida);
  }
}

async function lanzarTradingViewConDebugPort(
  ruta: string,
  deps: Dependencias,
): Promise<Pick<ChildProcess, 'exitCode'> | void> {
  // Matar procesos existentes primero
  try {
    await ejecutarArchivo('taskkill.exe', ['/F', '/IM', 'TradingView.exe']);
  } catch {}
  await esperar(2000);

  const preparar = deps.prepararEjecutableTradingView ?? prepararEjecutableTradingView;
  const ejecutable = await preparar(ruta);

  return (deps.iniciarProceso ?? iniciarSuelto)(ejecutable, ARGUMENTOS_CDP);
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function buscarTerminalesMt5Instalados(): Promise<string[]> {
  return buscarTerminalesMt5(
    [process.env['ProgramFiles'], process.env['ProgramFiles(x86)']].filter((c): c is string => Boolean(c)),
    join(process.env['APPDATA'] ?? '', 'MetaQuotes', 'Terminal'),
  );
}

async function detectarTerminalMt5Corriendo(): Promise<string | null> {
  try {
    const { stdout } = await ejecutarArchivo('wmic.exe', [
      'process', 'where', 'name="terminal64.exe"', 'get', 'ExecutablePath', '/format:list',
    ]);
    const rutas = [...stdout.matchAll(/ExecutablePath=(.+)/gi)]
      .map((m) => (m[1] ?? '').trim())
      .filter(Boolean);
    // Preferimos la copia estable: si MT5 se está auto-actualizando, la única
    // que corre puede ser la transitoria liveupdate, y en ese caso devolvemos
    // null para que mande el buscador de instalaciones.
    return rutas.find((ruta) => !esRutaDeActualizacion(ruta) && existsSync(ruta)) ?? null;
  } catch {}
  return null;
}

export class ConexionesTrader {
  private readonly fetchImpl: typeof fetch;
  private readonly estado: EstadoConexionesTrader = {
    vm: hostname(),
    tradingViewWeb: conexion('TradingView Web'),
    tradingViewDesktop: conexion('TradingView Desktop'),
    mt5: { ...conexion('MetaTrader 5'), cuentas: [] },
  };

  constructor(private readonly deps: Dependencias) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  actual(): EstadoConexionesTrader {
    return structuredClone(this.estado);
  }

  async conectarTradingViewWeb(): Promise<EstadoConexionesTrader> {
    this.estado.tradingViewWeb = {
      estado: 'conectando',
      titulo: 'TradingView Web',
      detalle: 'Abriendo el gráfico en el Navegador Quantum…',
    };
    try {
      await this.deps.navegador.abrir('https://www.tradingview.com/chart/');
      this.estado.tradingViewWeb = {
        estado: 'conectado',
        titulo: 'TradingView Web',
        detalle: 'Conectado localmente. No requiere URL ni MCP. Iniciá sesión manualmente si TradingView te la pide.',
      };
    } catch (error) {
      this.estado.tradingViewWeb = {
        estado: 'error',
        titulo: 'TradingView Web',
        detalle: error instanceof Error ? error.message : String(error),
      };
    }
    return this.actual();
  }

  async conectarTradingViewDesktop(): Promise<EstadoConexionesTrader> {
    this.estado.tradingViewDesktop = {
      estado: 'conectando',
      titulo: 'TradingView Desktop',
      detalle: 'Comprobando el control local…',
    };
    if (await this.cdpDisponible()) {
      this.estado.tradingViewDesktop = {
        estado: 'conectado',
        titulo: 'TradingView Desktop',
        detalle: 'Aplicación conectada por el canal local de Quantum.',
      };
      return this.actual();
    }

    const candidatosEstaticos = this.deps.candidatosTradingView ?? candidatosPorDefecto();
    const buscarStore = this.deps.buscarCandidatosStore ?? buscarCandidatosMicrosoftStore;
    const candidatosDinamicos = await buscarStore();
    // Get-AppxPackage ya devuelve instalaciones reales. existsSync puede dar
    // falso sobre WindowsApps por sus ACL aunque conozcamos la ruta exacta.
    const ejecutable = candidatosEstaticos.find((ruta) => existsSync(ruta))
      ?? candidatosDinamicos[0];
    if (!ejecutable) {
      this.estado.tradingViewDesktop = {
        estado: 'requiere_accion',
        titulo: 'TradingView Desktop',
        detalle: 'No encontré TradingView Desktop instalado. Instalalo y volvé a intentar.',
      };
      return this.actual();
    }

    try {
      const proceso = await lanzarTradingViewConDebugPort(ejecutable, this.deps);
      const seCerro = () => Boolean(proceso) && typeof proceso?.exitCode === 'number';
      if (await this.esperarConexion(seCerro)) return this.actual();

      if (seCerro()) {
        const motivo = existsSync(logTradingView())
          ? motivoDeSalida(readFileSync(logTradingView(), 'utf8'))
          : 'sin detalle';
        throw new Error(`TradingView se cerró al arrancar: ${motivo}`);
      }
      // Sin sesion previa: aterrizo en una pestaña nueva vacia. Navego esa
      // pestaña a un grafico por defecto y espero de nuevo antes de rendirme.
      const abrirGrafico = this.deps.abrirGraficoPorDefecto ?? abrirGraficoPorDefectoReal;
      if (await abrirGrafico(this.fetchImpl) && await this.esperarConexion()) {
        return this.actual();
      }

      this.estado.tradingViewDesktop = {
        estado: 'requiere_accion',
        titulo: 'TradingView Desktop',
        detalle: 'TradingView abrió pero el gráfico no respondió a tiempo. Tocá Conectar otra vez.',
      };
    } catch (error) {
      this.estado.tradingViewDesktop = {
        estado: 'error',
        titulo: 'TradingView Desktop',
        detalle: error instanceof Error ? error.message : String(error),
      };
    }
    return this.actual();
  }

  /**
   * Estado del pareo con el servidor MCP de MetaTrader 5.
   *
   * Sin clave NO es un error: el puente ya quedó conectado y la app anda. Lo
   * que sí queremos es que el usuario vea que le queda un paso, una sola vez.
   */
  private async pareoMt5(): Promise<PareoMcp | undefined> {
    const mcp = this.deps.mt5Mcp;
    if (!mcp) return undefined;
    if (!mcp.hayClave()) {
      return {
        estado: 'pendiente',
        detalle:
          'Conectado por el puente local. Para que el asistente además lea precios, posiciones y calendario en vivo, pegá la Clave API del MCP: se hace una sola vez.',
      };
    }
    if (await mcp.disponible()) {
      return { estado: 'lista', detalle: 'MCP pareado: precios, posiciones y calendario en vivo.' };
    }
    return {
      estado: 'rechazada',
      detalle:
        'MetaTrader 5 no reconoce la clave guardada. En Opciones → MCP, tocá Generar, Copiar y pegala de nuevo acá abajo.',
    };
  }

  /** El terminal en uso; si no hay ninguno abierto, el último que se usó. */
  async rutaTerminalMt5(): Promise<string | null> {
    // Con varios MetaTrader instalados (FTMO, Deriv) se puede fijar uno.
    const fijada = process.env['QH_TERMINAL_MT5']?.trim();
    if (fijada && /terminal64\.exe$/i.test(fijada)) return fijada;
    const detectada = await (this.deps.detectarTerminalMt5 ?? detectarTerminalMt5Corriendo)();
    // Si lo detectado es la copia liveupdate de la auto-actualización,
    // buscamos la instalación real en vez de pasarle esa ruta al puente.
    if (detectada && !esRutaDeActualizacion(detectada)) return detectada;
    const instalados = await (this.deps.buscarTerminalesMt5Instalados ?? buscarTerminalesMt5Instalados)();
    return instalados.find((r) => !esRutaDeActualizacion(r)) ?? null;
  }

  async conectarMt5(): Promise<EstadoConexionesTrader> {
    // Un clic en Conectar es un intento fresco: borra el recuerdo del último
    // fracaso para no devolver "no responde" con el terminal ya abierto.
    this.deps.mt5Mcp?.reintentar();
    this.estado.mt5 = {
      estado: 'conectando',
      titulo: 'MetaTrader 5',
      detalle: `Comprobando el puente local en ${this.estado.vm}…`,
      cuentas: [],
    };
    if (this.deps.mt5Local) {
      try {
        // No exigimos que MT5 ya este abierto: el puente lo levanta solo
        // (mt5.initialize() lanza el terminal). Solo le pasamos la ruta,
        // priorizando el terminal en uso para no abrir una segunda instancia.
        const ruta = await this.rutaTerminalMt5();
        if (!ruta) {
          this.estado.mt5 = {
            estado: 'requiere_accion',
            titulo: 'MetaTrader 5',
            detalle: 'No encontré MetaTrader 5 instalado. Instalalo, iniciá sesión una vez y volvé a tocar Conectar.',
            cuentas: [],
          };
          return this.actual();
        }
        const datos = await this.deps.mt5Local.iniciar(ruta);
        const cuentas = Array.isArray(datos.cuentas) ? datos.cuentas.map(String) : [];
        const cuentaActiva = datos.cuentaActiva === undefined ? undefined : String(datos.cuentaActiva);
        const pareo = await this.pareoMt5();
        this.estado.mt5 = {
          estado: 'conectado',
          titulo: 'MetaTrader 5',
          detalle: `${datos.demo ? 'Cuenta demo' : 'Cuenta real'} ${cuentaActiva ?? ''} conectada en ${this.estado.vm}.`.replace(/\s+/g, ' ').trim(),
          cuentas,
          ...(cuentaActiva ? { cuentaActiva } : {}),
          ...(pareo ? { pareo } : {}),
        };
        return this.actual();
      } catch (error) {
        this.estado.mt5 = {
          estado: 'requiere_accion',
          titulo: 'MetaTrader 5',
          detalle: error instanceof Error ? error.message : String(error),
          cuentas: [],
        };
        return this.actual();
      }
    }
    const bridgeUrl = (this.deps.mt5BridgeUrl ?? process.env['QH_MT5_BRIDGE_URL'] ?? '').replace(/\/$/, '');
    if (bridgeUrl) {
      try {
        const respuesta = await this.fetchImpl(`${bridgeUrl}/health`, {
          signal: AbortSignal.timeout(2500),
        });
        if (!respuesta.ok) throw new Error(`El puente respondió ${respuesta.status}.`);
        const datos = (await respuesta.json()) as { cuentas?: unknown; cuentaActiva?: unknown };
        const cuentas = Array.isArray(datos.cuentas) ? datos.cuentas.map(String) : [];
        const cuentaActiva = datos.cuentaActiva === undefined ? undefined : String(datos.cuentaActiva);
        const pareo = await this.pareoMt5();
        this.estado.mt5 = {
          estado: 'conectado',
          titulo: 'MetaTrader 5',
          detalle: cuentaActiva
            ? `Conectado en ${this.estado.vm}. Cuenta activa: ${cuentaActiva}.`
            : `Conectado en ${this.estado.vm}.`,
          cuentas,
          ...(cuentaActiva ? { cuentaActiva } : {}),
          ...(pareo ? { pareo } : {}),
        };
        return this.actual();
      } catch (error) {
        this.estado.mt5 = {
          estado: 'error',
          titulo: 'MetaTrader 5',
          detalle: `El puente local no respondió: ${error instanceof Error ? error.message : String(error)}`,
          cuentas: [],
        };
        return this.actual();
      }
    }

    try {
      const abierto = await this.mt5Abierto();
      this.estado.mt5 = abierto
        ? {
            estado: 'requiere_accion',
            titulo: 'MetaTrader 5',
            detalle: `MT5 está abierto en ${this.estado.vm}, pero el puente Quantum todavía no está activo.`,
            cuentas: [],
          }
        : {
            estado: 'requiere_accion',
            titulo: 'MetaTrader 5',
            detalle: 'Abrí MT5, iniciá sesión en la cuenta y volvé a tocar Conectar.',
            cuentas: [],
          };
    } catch (error) {
      this.estado.mt5 = {
        estado: 'error',
        titulo: 'MetaTrader 5',
        detalle: error instanceof Error ? error.message : String(error),
        cuentas: [],
      };
    }
    return this.actual();
  }

  /** Espera hasta 15s a que el canal local quede disponible y actualiza el estado si lo logra. */
  private async esperarConexion(seCerro: () => boolean = () => false): Promise<boolean> {
    for (let intento = 0; intento < 15 && !seCerro(); intento += 1) {
      await esperar(1000);
      if (await this.cdpDisponible()) {
        this.estado.tradingViewDesktop = {
          estado: 'conectado',
          titulo: 'TradingView Desktop',
          detalle: 'Aplicación abierta y conectada por el canal local de Quantum.',
        };
        return true;
      }
    }
    return false;
  }

  private async cdpDisponible(): Promise<boolean> {
    try {
      const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
        signal: AbortSignal.timeout(1200),
      });
      if (!respuesta.ok) return false;
      const objetivos = (await respuesta.json()) as ObjetivoCdp[];
      // "tradingview" solo (sin ".com") hace falso positivo contra la copia
      // local ("TradingViewCDP") en un lanzamiento fresco sin chart abierto.
      // Verificado en vivo el 2026-08-17.
      return objetivos.some(
        (objetivo) => objetivo.type === 'page' && /tradingview\.com/i.test(objetivo.url ?? ''),
      );
    } catch {
      return false;
    }
  }

  /**
   * El cartel "MetaTrader 5 listo" era un recuerdo del último éxito: cerrabas
   * el terminal y seguía mintiendo, con el botón muerto y sin manera de
   * reconectar. Cada vez que la interface pide el estado, acá se comprueba
   * que el terminal siga vivo de verdad.
   *
   * Se observa el proceso y no se le pega al /health del puente, porque ese
   * endpoint llama mt5.initialize() y eso arranca el terminal solo: un sondeo
   * así reabriría MT5 sin que nadie lo pida.
   */
  async comprobarVida(): Promise<EstadoConexionesTrader> {
    if (this.estado.mt5.estado !== 'conectado') return this.actual();
    if (await this.mt5Abierto()) return this.actual();
    this.estado.mt5 = {
      estado: 'requiere_accion',
      titulo: 'MetaTrader 5',
      detalle:
        'MetaTrader 5 se desconectó (lo cerraste o se cayó el terminal). Abrilo, iniciá sesión y volvé a tocar Conectar.',
      cuentas: [],
    };
    return this.actual();
  }

  private async mt5Abierto(): Promise<boolean> {
    const listar = this.deps.listarProcesos ?? (async () => {
      const { stdout } = await ejecutarArchivo('tasklist.exe', [
        '/FI', 'IMAGENAME eq terminal64.exe', '/FO', 'CSV', '/NH',
      ]);
      return stdout;
    });
    return /terminal64\.exe/i.test(await listar());
  }
}
