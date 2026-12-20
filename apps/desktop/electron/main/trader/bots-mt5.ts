import { gunzipSync } from 'node:zlib';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { ErrorMt5, ErrorValidacion } from '../errores-rpc.js';
import { incluirLocales, inputsDe, instrumentar, magicoDe } from './instrumentar-ea.js';
import type { EstadoMt5, ResultadoBot, SimboloMt5 } from './mt5-local.js';

/**
 * El circuito de los bots en MetaTrader 5: instalar y compilar el EA, correrlo
 * en el probador de estrategias y ponerlo a operar en una cuenta demo.
 *
 * Todo pasa por la línea de comandos de MT5, que tiene dos límites:
 * - `terminal64.exe /config:...` sólo se lee al ARRANCAR. Para probar o para
 *   poner a operar hay que cerrar el terminal y volverlo a abrir.
 * - El gráfico que abre `[StartUp]` no se guarda: si MT5 se cierra, el bot deja
 *   de operar y no vuelve solo.
 */

/** Sin latido nuevo en este tiempo el bot no está corriendo (escribe cada 5 s). */
const LATIDO_VENCIDO_MS = 20_000;
const CARPETA = 'QuantumTrader';
const NOMBRE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const ESPERA_TESTER_MS = 15 * 60_000;
/** Un año de ticks son cientos de MB por símbolo: con menos que esto libre no se bajan. */
const DISCO_PARA_TICKS_GB = 5;

/** Los valores de ENUM_TIMEFRAMES: en un .set va el número, no el nombre. */
const PERIODOS: Record<string, number> = {
  M1: 1, M5: 5, M15: 15, M30: 30, H1: 16385, H4: 16388, D1: 16408,
};

/** Lo que se sabe del bot, guardado al lado del .mq5. */
export interface FichaBot {
  nombre: string;
  simbolo: string;
  temporalidad: string;
  /** Sin lote, stop ni take profit fijos: los decide el EA (los cargados de un archivo). */
  lote?: number;
  stopPuntos?: number;
  tpPuntos?: number;
  estrategia: string;
  /** Marca sus operaciones en la cuenta: de ahí salen los resultados en vivo. */
  magico?: number;
  /** La última vez que se puso a operar. */
  operacion?: { cuenta: string; servidor: string; demo: boolean; desde: string };
  /** Lo último leído de `operacion.cuenta`. */
  enVivo?: ResultadoBot & { leidoEn: string };
  ultimoTest?: ResultadoTest;
}

export interface ResultadoTest {
  simbolo: string;
  temporalidad: string;
  desde: string;
  hasta: string;
  modelo: string;
  moneda: string;
  deposito: number;
  gananciaNeta: number;
  /** null cuando no hubo perdedoras: el factor sería infinito. */
  factorBeneficio: number | null;
  drawdown: number;
  drawdownPct: number;
  operaciones: number;
  ganadoras: number;
  perdedoras: number;
  probadoEn: string;
  /**
   * Segundos de cada parte (20/12/2026: una segunda prueba tardó 5 minutos en
   * arrancar). cerrarMt5: cerrar el puente y MetaTrader; prueba: desde que se
   * lanza MT5 con el probador hasta que se cierra solo.
   */
  tiempos?: { cerrarMt5S: number; pruebaS: number };
  /** El reporte HTML de MT5: el motor lo lee para decir si pudo ser suerte. */
  informe?: string;
}

export interface TrabajoBot {
  nombre: string;
  tipo: 'backtest' | 'operar';
  fase: 'esperando_confirmacion' | 'corriendo' | 'listo' | 'cancelado' | 'error';
  motivo?: string;
  resultado?: unknown;
}

export interface Confirmacion {
  titulo: string;
  mensaje: string;
  detalle: string;
  aceptar: string;
  advertencia?: boolean;
}

interface PuenteMt5 {
  disponible(): Promise<boolean>;
  estado(): Promise<EstadoMt5>;
  simbolo(nombre: string): Promise<SimboloMt5>;
  resultados?(magicos: number[]): Promise<{ cuenta: string; resultados: Record<string, ResultadoBot> }>;
  cerrar(): void;
}

type Lanzado = { termino: Promise<number | null> };

export interface DependenciasBots {
  puente: PuenteMt5;
  /** Conecta MT5 como el botón Conectar. Devuelve el motivo si no pudo. */
  conectar: () => Promise<{ conectado: boolean; detalle: string }>;
  /** El terminal64.exe en uso, o el último usado. */
  rutaTerminal: () => Promise<string | null>;
  confirmar: (pedido: Confirmacion) => Promise<boolean>;
  /**
   * Mide el bot contra la estrategia activa y el guardián antes de ponerlo:
   * devuelve los motivos por los que no puede operar (vacío si puede).
   */
  verificarBot?: (bot: { simbolo: string; lote?: number; stopPuntos?: number; tpPuntos?: number }) => Promise<string[]>;
  /** %APPDATA%\MetaQuotes\Terminal */
  carpetaDatos: string;
  compilar?: (metaeditor: string, fuente: string, log: string) => Promise<void>;
  /** Pide al terminal que se cierre. Devuelve false si sigue abierto. */
  cerrarTerminal?: (ruta: string) => Promise<boolean>;
  /** Lanza el terminal con esa configuración; `termino` se cumple cuando se cierra. */
  lanzarTerminal?: (ruta: string, config: string) => Lanzado;
  discoLibreGb?: (carpeta: string) => Promise<number>;
  esperar?: (ms: number) => Promise<void>;
}

const ejecutar = promisify(execFile);

async function compilarReal(metaeditor: string, fuente: string, log: string): Promise<void> {
  try {
    await ejecutar(metaeditor, [`/compile:${fuente}`, `/log:${log}`], { windowsHide: true, timeout: 60_000 });
  } catch (error) {
    // MetaEditor devuelve 1 cuando compila BIEN y 0 cuando no: el código de
    // salida no sirve, manda el log. Sólo importa si no llegó a correr.
    if (typeof (error as { code?: unknown }).code !== 'number') throw error;
  }
}

async function cerrarTerminalReal(ruta: string): Promise<boolean> {
  // CloseMainWindow es la cruz de la ventana: MT5 guarda todo al salir. Nunca
  // se lo mata, aunque no cierre.
  const { stdout } = await ejecutar('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    '$p = @(Get-Process terminal64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:QH_TERMINAL });'
      + ' foreach ($x in $p) { [void]$x.CloseMainWindow() };'
      + ' foreach ($x in $p) { [void]$x.WaitForExit(30000) };'
      + ' @($p | Where-Object { -not $_.HasExited }).Count',
  ], { windowsHide: true, timeout: 60_000, env: { ...process.env, QH_TERMINAL: ruta } });
  return stdout.trim() === '0';
}

function lanzarTerminalReal(ruta: string, config: string): Lanzado {
  // Suelto: si se cierra la app, el bot tiene que seguir operando.
  const proceso = spawn(ruta, [`/config:${config}`], { detached: true, stdio: 'ignore' });
  const termino = new Promise<number | null>((resolver, rechazar) => {
    proceso.once('exit', (codigo) => resolver(codigo));
    proceso.once('error', rechazar);
  });
  proceso.unref();
  return { termino };
}

/** MT5 escribe y lee sus .ini, .set y logs en UTF-16 con BOM. */
const escribirUtf16 = (ruta: string, texto: string): Promise<void> =>
  writeFile(ruta, `\uFEFF${texto}`, 'utf16le');

async function leerTexto(ruta: string): Promise<string> {
  const datos = await readFile(ruta);
  const utf16 = datos[0] === 0xff && datos[1] === 0xfe;
  return datos.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
}

async function discoLibreReal(carpeta: string): Promise<number> {
  const { bavail, bsize } = await statfs(carpeta);
  return (bavail * bsize) / 1024 ** 3;
}

const noExiste = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Lee un archivo `clave=valor` del EA. null si todavía no existe. */
async function leerPares(ruta: string): Promise<Record<string, string> | null> {
  try {
    const pares: Record<string, string> = {};
    for (const linea of (await leerTexto(ruta)).split(/\r?\n/)) {
      const corte = linea.indexOf('=');
      if (corte > 0) pares[linea.slice(0, corte)] = linea.slice(corte + 1);
    }
    return pares;
  } catch (error) {
    // EBUSY: el EA lo está escribiendo justo ahora. La próxima vuelta lo lee.
    if (noExiste(error) || (error as NodeJS.ErrnoException).code === 'EBUSY') return null;
    throw error;
  }
}

/**
 * Los `input` del código con su valor, como los espera un archivo .set. Los que
 * no son un número o true/false (un enum, un texto) quedan afuera: en un .set
 * MT5 los leería como 0.
 */
export function parametrosDe(codigo: string): Record<string, string> {
  const salida: Record<string, string> = {};
  for (const { nombre, valor } of inputsDe(codigo)) {
    const periodo = /^PERIOD_(\w+)$/.exec(valor)?.[1];
    const literal = periodo ? PERIODOS[periodo] : valor;
    if (literal !== undefined && /^(true|false|-?\d+(\.\d+)?)$/.test(String(literal))) salida[nombre] = String(literal);
  }
  return salida;
}

/**
 * Qué parámetros del reporte NO son los del código. El probador guarda los de
 * la corrida anterior y los reusa aunque el EA se haya recompilado con otros:
 * sin este control se informan resultados de una versión vieja del bot.
 * Los nombres `Inp...` no se traducen; el resto del reporte sí.
 */
export function parametrosDistintos(reporteHtml: string, esperados: Record<string, string>): string[] {
  const texto = reporteHtml.replace(/<[^>]+>/g, ' ');
  return Object.entries(esperados).flatMap(([nombre, esperado]) => {
    const visto = new RegExp(`\\b${nombre}=(\\S+)`).exec(texto)?.[1];
    const igual = visto === esperado || (visto !== undefined && Number(visto) === Number(esperado));
    return igual ? [] : [`${nombre}: se esperaba ${esperado} y corrió con ${visto ?? 'nada'}`];
  });
}

function erroresDeCompilacion(log: string): string[] {
  return log
    .split(/\r?\n/)
    .filter((l) => /: error /.test(l))
    .map((l) => l.replace(/^.*\((\d+),\d+\)\s*:\s*/, 'línea $1: '))
    .slice(0, 10);
}

const fechaMt5 = (iso: string): string => iso.replaceAll('-', '.');

function validarFecha(valor: unknown, porDefecto: Date): string {
  const texto = String(valor ?? '').trim() || porDefecto.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || Number.isNaN(Date.parse(texto))) {
    throw new ErrorValidacion('Las fechas van como AAAA-MM-DD.');
  }
  return texto;
}

function nombreValido(valor: unknown): string {
  const nombre = String(valor ?? '').trim();
  if (!NOMBRE.test(nombre)) throw new ErrorValidacion('Nombre de bot inválido.');
  return nombre;
}

/** El stop tiene que ser al menos esto por el spread actual (igual que InpMinStopSpreads del EA). */
export const STOP_MINIMO_EN_SPREADS = 3;

export class BotsMt5 {
  private trabajo: TrabajoBot | null = null;
  private reconectando: Promise<void> | null = null;
  private readonly esperar: (ms: number) => Promise<void>;

  constructor(private readonly deps: DependenciasBots) {
    this.esperar = deps.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Guarda el .mq5 en la carpeta de expertos del terminal en uso y lo compila. */
  async instalar(args: Record<string, unknown>): Promise<unknown> {
    const nombre = nombreValido(args['nombre']);
    const codigo = codigoDelPedido(args);
    if (!codigo.includes('OnTick')) throw new ErrorValidacion('Falta el código del bot.');
    this.exigirLibre();
    await this.conectado();
    const { experts } = await this.carpetas();
    // Recompilar un EA puesto en un gráfico lo recarga en el acto: cambiaría
    // un bot que la persona ya confirmó sin volver a preguntarle.
    if (await this.vivo(nombre)) {
      throw new ErrorValidacion(`${nombre} está operando ahora. Detenelo antes de cambiarlo, o usá otro nombre.`);
    }

    const simbolo = await this.deps.puente.simbolo(String(args['simbolo'] ?? ''));
    const magico = magicoDe(codigo);
    const ficha = {
      nombre,
      simbolo: simbolo.simbolo,
      temporalidad: String(args['temporalidad'] ?? ''),
      lote: Number(args['lote']),
      stopPuntos: Number(args['stop_puntos']),
      tpPuntos: Number(args['tp_puntos']),
      estrategia: String(args['estrategia'] ?? ''),
      ...(magico !== undefined ? { magico } : {}),
    } satisfies FichaBot;
    if (!(ficha.temporalidad in PERIODOS)) throw new ErrorValidacion('Temporalidad inválida.');
    if (!(ficha.lote >= simbolo.loteMinimo && ficha.lote <= simbolo.loteMaximo)) {
      throw new ErrorValidacion(
        `En ${simbolo.simbolo} el lote va de ${simbolo.loteMinimo} a ${simbolo.loteMaximo}, de a ${simbolo.lotePaso}.`,
      );
    }
    if (!(Math.min(ficha.stopPuntos, ficha.tpPuntos) >= simbolo.distanciaMinima)) {
      throw new ErrorValidacion(`El bróker pide SL y TP a ${simbolo.distanciaMinima} puntos o más en ${simbolo.simbolo}.`);
    }
    // Un stop casi del tamaño del spread pierde casi siempre por costo (prueba
    // del 20/12/2026: stop de 300 puntos con spread de 260, 8 de cada 10 perdidas).
    if (simbolo.spread > 0 && ficha.stopPuntos < STOP_MINIMO_EN_SPREADS * simbolo.spread) {
      throw new ErrorValidacion(
        `El stop de ${ficha.stopPuntos} puntos es menos de ${STOP_MINIMO_EN_SPREADS} veces el spread actual de ` +
          `${simbolo.simbolo} (${simbolo.spread} puntos): perdería casi siempre por costo. Usá el stop de la ` +
          'estrategia o pedíselo a la persona.',
      );
    }

    await mkdir(experts, { recursive: true });
    const errores = await this.compilar(join(experts, `${nombre}.mq5`), codigo);
    if (errores.length > 0) return { ok: false, tipo: 'COMPILACION', nombre, errores };
    await this.guardarFicha(experts, ficha);
    const porPunto = simbolo.valorPunto * ficha.lote;
    return {
      ok: true,
      compilado: true,
      nombre,
      simbolo: simbolo.simbolo,
      estrategia: ficha.estrategia,
      punto: simbolo.punto,
      spread_puntos: simbolo.spread,
      stop_en_precio: Number((ficha.stopPuntos * simbolo.punto).toFixed(simbolo.digitos)),
      perdida_por_stop: Number((ficha.stopPuntos * porPunto).toFixed(2)),
      ganancia_por_tp: Number((ficha.tpPuntos * porPunto).toFixed(2)),
      siguiente_paso: 'Probarlo con trader_probar_ea antes de ponerlo a operar.',
    };
  }

  /**
   * Carga un EA de un archivo .mq5: lo adapta al circuito (ver
   * `instrumentar-ea.ts`), lo copia a MetaTrader y lo compila. No opera.
   */
  async cargar(args: Record<string, unknown>): Promise<unknown> {
    const archivo = String(args['archivo'] ?? '').trim();
    if (!isAbsolute(archivo) || !/\.mq5$/i.test(archivo)) {
      throw new ErrorValidacion('Hace falta la ruta completa de un archivo .mq5. Un .ex5 ya compilado no sirve.');
    }
    const nombre = nombreValido(args['nombre'] || basename(archivo).replace(/\.mq5$/i, '').replace(/\W/g, '_').slice(0, 40));
    const temporalidad = String(args['temporalidad'] ?? '');
    if (!(temporalidad in PERIODOS)) throw new ErrorValidacion('Temporalidad inválida.');
    this.exigirLibre();
    let original: string;
    try {
      original = await incluirLocales(archivo);
    } catch (error) {
      if (noExiste(error)) throw new ErrorValidacion(`No existe el archivo ${archivo}.`);
      throw error;
    }
    const codigo = instrumentar(original, nombre);
    await this.conectado();
    const { experts } = await this.carpetas();
    if (await this.vivo(nombre)) {
      throw new ErrorValidacion(`${nombre} está operando ahora. Detenelo antes de cambiarlo, o usá otro nombre.`);
    }
    const magico = magicoDe(codigo)!;
    for (const otro of await this.nombres(experts)) {
      if (otro !== nombre && (await this.ficha(experts, otro)).magico === magico) {
        throw new ErrorValidacion(`${otro} usa el mismo número mágico (${magico}): se mezclarían sus resultados. Cambialo en el EA.`);
      }
    }
    const simbolo = await this.deps.puente.simbolo(String(args['simbolo'] ?? ''));
    await mkdir(experts, { recursive: true });
    const errores = await this.compilar(join(experts, `${nombre}.mq5`), codigo);
    if (errores.length > 0) return { ok: false, tipo: 'COMPILACION', nombre, errores };
    const riesgo = inputsDe(codigo).filter((i) => /riesgo|risk|lot|apalanc|leverage|stop/i.test(i.nombre));
    const ficha: FichaBot = {
      nombre,
      simbolo: simbolo.simbolo,
      temporalidad,
      estrategia: `EA cargado de ${basename(archivo)}. ${
        riesgo.length ? riesgo.map((i) => `${i.nombre}=${i.valor}`).join(', ') : 'No declara parámetros de riesgo'}`,
      magico,
    };
    await this.guardarFicha(experts, ficha);
    return {
      ok: true, compilado: true, nombre, simbolo: ficha.simbolo, temporalidad, estrategia: ficha.estrategia,
      siguiente_paso: 'Probarlo con trader_probar_ea antes de ponerlo a operar.',
    };
  }

  /** Arranca el backtest y vuelve enseguida: el avance se lee con `estado()`. */
  async probar(args: Record<string, unknown>): Promise<TrabajoBot> {
    const nombre = nombreValido(args['nombre']);
    const hoy = new Date();
    const hasta = validarFecha(args['hasta'], hoy);
    const desde = validarFecha(args['desde'], new Date(hoy.getTime() - 365 * 86_400_000));
    if (desde >= hasta) throw new ErrorValidacion('La fecha desde tiene que ser anterior a hasta.');
    const deposito = Number(args['deposito'] ?? 10_000);
    if (!(deposito >= 100 && deposito <= 100_000_000)) throw new ErrorValidacion('El depósito va de 100 a 100.000.000.');
    const ticks = args['ticks_reales'] === true;
    if (ticks) {
      const libre = await (this.deps.discoLibreGb ?? discoLibreReal)(this.deps.carpetaDatos);
      if (libre < DISCO_PARA_TICKS_GB) {
        throw new ErrorValidacion(
          `Quedan ${libre.toFixed(1)} GB libres y la prueba con ticks reales baja mucho historial. Liberá espacio (hacen falta ${DISCO_PARA_TICKS_GB} GB) o probá sin ticks reales.`,
        );
      }
    }

    this.exigirLibre();
    const { experts } = await this.carpetas();
    const ficha = await this.ficha(experts, nombre);
    await this.exigirNingunoOperando(experts);
    return this.empezar({ nombre, tipo: 'backtest', fase: 'esperando_confirmacion' }, async (trabajo) => {
      const acepta = await this.deps.confirmar({
        titulo: 'Probar bot en MetaTrader 5',
        mensaje: `Para probar ${nombre} hay que cerrar MetaTrader 5 un momento.`,
        detalle: [
          ficha.estrategia,
          `Período: ${desde} a ${hasta}`,
          '',
          'Es una simulación sobre historia: no toca la cuenta. MetaTrader se cierra, hace la prueba y se vuelve a abrir solo. '
            + 'Si tenés otros bots corriendo en MetaTrader, se frenan mientras dura.',
        ].join('\n'),
        aceptar: 'Probar',
      });
      if (!acepta) return false;
      trabajo.fase = 'corriendo';
      trabajo.resultado = await this.correrProbador(ficha, { desde, hasta, deposito, ticks });
      return true;
    });
  }

  /** Pide confirmación con la cuenta a la vista y pone el bot en un gráfico. */
  async operar(args: Record<string, unknown>): Promise<TrabajoBot> {
    const nombre = nombreValido(args['nombre']);
    this.exigirLibre();
    await this.conectado();
    const { experts } = await this.carpetas();
    const ficha = await this.ficha(experts, nombre);
    await this.exigirNingunoOperando(experts);
    const cuenta = await this.cuentaOperable();
    const motivos = this.deps.verificarBot
      ? await this.deps.verificarBot({
          simbolo: ficha.simbolo,
          ...(ficha.lote !== undefined ? { lote: ficha.lote } : {}),
          ...(ficha.stopPuntos !== undefined ? { stopPuntos: ficha.stopPuntos } : {}),
          ...(ficha.tpPuntos !== undefined ? { tpPuntos: ficha.tpPuntos } : {}),
        })
      : [];
    if (motivos.length > 0) {
      throw new ErrorValidacion(`La estrategia activa no deja poner ${nombre}: ${motivos.join(' ')}`);
    }
    return this.empezar({ nombre, tipo: 'operar', fase: 'esperando_confirmacion' }, async (trabajo) => {
      const test = ficha.ultimoTest;
      const esFtmo = /ftmo/i.test(String(cuenta.servidor));
      const acepta = await this.deps.confirmar({
        titulo: 'Poner bot a operar',
        mensaje: `${nombre} va a abrir operaciones SOLO, sin volver a preguntarte.`,
        detalle: [
          `Cuenta: ${cuenta.cuentaActiva} (${cuenta.demo === true ? 'DEMO' : 'REAL, DINERO REAL'}) en ${cuenta.servidor}`,
          `Símbolo: ${ficha.simbolo}, ${ficha.temporalidad}`,
          ...(ficha.lote === undefined
            ? ['Lote, stop loss y take profit: los decide el EA. Puede no usar stop.']
            : [`Lote: ${ficha.lote}`, `Stop loss: ${ficha.stopPuntos} puntos. Take profit: ${ficha.tpPuntos} puntos.`]),
          ficha.estrategia,
          test
            ? `Última prueba (${test.desde} a ${test.hasta}): ${test.gananciaNeta} ${test.moneda}, ${test.operaciones} operaciones, caída máxima ${test.drawdownPct}%.`
            : 'ATENCIÓN: este bot nunca se probó.',
          ...(esFtmo
            ? ['ATENCIÓN: es una cuenta de FTMO. Si es una evaluación, las pérdidas del bot cuentan para el límite.']
            : []),
          '',
          'MetaTrader se cierra y se vuelve a abrir con Algo Trading prendido, que vale para todos los bots del terminal. '
            + 'Si cerrás MetaTrader, el bot deja de operar.',
        ].join('\n'),
        aceptar: 'Poner a operar',
        advertencia: true,
      });
      if (!acepta) return false;
      trabajo.fase = 'corriendo';
      trabajo.resultado = await this.enganchar(ficha, String(cuenta.cuentaActiva));
      return true;
    });
  }

  /** Le pide al bot que se saque del gráfico. No cierra la posición abierta. */
  async detener(args: Record<string, unknown>): Promise<unknown> {
    const nombre = nombreValido(args['nombre']);
    if (!(await this.vivo(nombre))) return { ok: true, nombre, estaba_operando: false };
    const orden = this.comun(nombre, '.detener');
    await writeFile(orden, '');
    try {
      for (let i = 0; i < 20; i += 1) {
        await this.esperar(1000);
        const datos = await leerPares(this.comun(nombre, '.estado.txt'));
        if (datos?.['estado'] === 'detenido') {
          const abierta = datos['posicion'] === 'si';
          return {
            ok: true,
            nombre,
            estaba_operando: true,
            posicion_abierta: abierta,
            ...(abierta
              ? { aviso: 'Quedó una posición abierta con su stop loss y su take profit: el bot no la cierra.' }
              : {}),
          };
        }
      }
    } finally {
      await rm(orden, { force: true });
    }
    throw new ErrorMt5(`${nombre} no contestó al pedido de detenerse. Sacalo a mano del gráfico en MetaTrader 5.`);
  }

  async estado(): Promise<unknown> {
    const { experts } = await this.carpetas();
    const bots = [];
    for (const nombre of await this.nombres(experts)) {
      const vivo = await this.vivo(nombre);
      bots.push({
        ...(await this.ficha(experts, nombre)),
        operando: vivo !== null,
        ...(vivo
          ? {
              cuenta: vivo['cuenta'],
              demo: vivo['demo'] === 'si',
              puede_abrir_operaciones: vivo['habilitado'] === 'si',
              posicion_abierta: vivo['posicion'] === 'si',
            }
          : {}),
      });
    }
    return { trabajo: this.trabajo, bots };
  }

  /**
   * `estado()` más lo que ganó o perdió cada bot en su cuenta. Sólo se puede
   * leer la cuenta abierta: de las otras queda lo último leído, con su fecha.
   * No abre MetaTrader: mirar el panel no puede levantar un programa.
   */
  async panel(): Promise<unknown> {
    const { experts } = await this.carpetas();
    let avisoResultados: string | undefined;
    const fichas = await Promise.all((await this.nombres(experts)).map((n) => this.ficha(experts, n)));
    const operados = fichas.filter((f) => f.operacion && f.magico !== undefined);
    // Con una prueba en curso MetaTrader está cerrado: preguntarle lo abriría.
    if (operados.length > 0 && this.trabajo?.fase !== 'corriendo') {
      try {
        if (!(await this.deps.puente.disponible())) throw new Error('MetaTrader 5 no está conectado');
        const { cuenta, resultados } = await this.deps.puente.resultados!(operados.map((f) => f.magico!));
        for (const f of operados) {
          const r = resultados[String(f.magico)];
          if (f.operacion!.cuenta !== cuenta || !r) continue;
          await this.guardarFicha(experts, { ...f, enVivo: { ...r, leidoEn: new Date().toISOString() } });
        }
      } catch (error) {
        avisoResultados = `No pude leer los resultados de ahora (${error instanceof Error ? error.message : String(error)}). Se muestra lo último leído.`;
      }
    }
    return { ...(await this.estado() as object), ...(avisoResultados ? { avisoResultados } : {}) };
  }

  // --- trabajo en segundo plano ---------------------------------------------

  /** Lo que está en curso (una prueba o poner un bot), o null. Lo usa la actualización segura. */
  enCurso(): string | null {
    if (this.trabajo?.fase === 'corriendo' || this.trabajo?.fase === 'esperando_confirmacion') {
      return `${this.trabajo.tipo === 'backtest' ? 'probando' : 'poniendo a operar'} ${this.trabajo.nombre}`;
    }
    return null;
  }

  private exigirLibre(): void {
    if (this.trabajo?.fase === 'corriendo' || this.trabajo?.fase === 'esperando_confirmacion') {
      throw new ErrorValidacion(`Todavía está en curso ${this.trabajo.tipo} de ${this.trabajo.nombre}. Esperá a que termine.`);
    }
  }

  private empezar(trabajo: TrabajoBot, tarea: (t: TrabajoBot) => Promise<boolean>): TrabajoBot {
    this.exigirLibre();
    this.trabajo = trabajo;
    void tarea(trabajo).then(
      (hecho) => {
        trabajo.fase = hecho ? 'listo' : 'cancelado';
      },
      (error: unknown) => {
        trabajo.motivo = error instanceof Error ? error.message : String(error);
        trabajo.fase = 'error';
      },
    );
    return { ...trabajo };
  }

  private async correrProbador(
    ficha: FichaBot,
    pedido: { desde: string; hasta: string; deposito: number; ticks: boolean },
  ): Promise<ResultadoTest> {
    const { ruta, datos, experts } = await this.carpetas();
    const esperados = parametrosDe(await leerTexto(join(experts, `${ficha.nombre}.mq5`)));
    const perfiles = join(datos, 'MQL5', 'Profiles', 'Tester');
    await mkdir(perfiles, { recursive: true });
    const lineas = Object.entries(esperados).map(([k, v]) => `${k}=${v}`);
    await escribirUtf16(join(perfiles, `${ficha.nombre}.set`), `${lineas.join('\r\n')}\r\n`);
    const salida = this.comun(ficha.nombre, '.test.txt');
    const reporte = join(datos, `QuantumTrader_${ficha.nombre}.htm`);
    await rm(salida, { force: true });
    await rm(reporte, { force: true });
    const config = join(experts, 'probador.ini');
    await escribirUtf16(config, [
      '[Tester]',
      `Expert=${CARPETA}\\${ficha.nombre}`,
      `ExpertParameters=${ficha.nombre}.set`,
      `Symbol=${ficha.simbolo}`,
      `Period=${ficha.temporalidad}`,
      'Optimization=0',
      `Model=${pedido.ticks ? 4 : 1}`,
      `FromDate=${fechaMt5(pedido.desde)}`,
      `ToDate=${fechaMt5(pedido.hasta)}`,
      'ForwardMode=0',
      `Deposit=${pedido.deposito}`,
      'Leverage=1:100',
      'Visual=0',
      'UseLocal=1',
      'UseRemote=0',
      'UseCloud=0',
      `Report=QuantumTrader_${ficha.nombre}`,
      'ReplaceReport=1',
      'ShutdownTerminal=1',
      '',
    ].join('\r\n'));

    const inicio = new Date();
    const segundos = (desde: number): number => Math.round((Date.now() - desde) / 100) / 10;
    try {
      const t0 = Date.now();
      await this.cerrarTodo(ruta);
      const cerrarMt5S = segundos(t0);
      const t1 = Date.now();
      const { termino } = this.lanzar(ruta, config);
      const fin = await Promise.race([
        termino.then(() => true),
        this.esperar(ESPERA_TESTER_MS).then(() => false),
      ]);
      const pruebaS = segundos(t1);
      console.info(`[bots] prueba de ${ficha.nombre}: cerrar MT5 ${cerrarMt5S} s, probador ${pruebaS} s`);
      if (!fin) {
        await this.cerrarTerminal(ruta);
        throw new ErrorMt5(
          `La prueba tardó más de 15 minutos (cerrar MetaTrader llevó ${cerrarMt5S} s). Probá con un período más corto.`,
        );
      }
      const r = await leerPares(salida);
      if (!r) throw new ErrorMt5(`MetaTrader no pudo hacer la prueba: ${await this.motivoDelLog(datos, inicio)}`);
      if (r['estado'] !== 'ok') throw new ErrorMt5(`El bot no arrancó en la prueba: ${r['motivo'] ?? 'sin motivo'}`);
      const distintos = parametrosDistintos(await leerTexto(reporte), esperados);
      if (distintos.length > 0) {
        throw new ErrorMt5(`MetaTrader probó el bot con otros parámetros, el resultado no vale: ${distintos.join('; ')}`);
      }
      const n = (clave: string): number => Number(r[clave]);
      const perdedoras = n('perdedoras');
      const resultado: ResultadoTest = {
        simbolo: r['simbolo'] ?? ficha.simbolo,
        temporalidad: ficha.temporalidad,
        desde: pedido.desde,
        hasta: pedido.hasta,
        modelo: pedido.ticks ? 'ticks reales' : 'precios de velas de 1 minuto',
        moneda: r['moneda'] ?? '',
        deposito: n('deposito'),
        gananciaNeta: n('ganancia_neta'),
        factorBeneficio: perdedoras > 0 ? Math.round(n('factor_beneficio') * 100) / 100 : null,
        drawdown: n('drawdown'),
        drawdownPct: n('drawdown_pct'),
        operaciones: n('operaciones'),
        ganadoras: n('ganadoras'),
        perdedoras,
        probadoEn: new Date().toISOString(),
        informe: reporte,
        tiempos: { cerrarMt5S, pruebaS },
      };
      await this.guardarFicha(experts, { ...ficha, ultimoTest: resultado });
      return resultado;
    } finally {
      // Salga como salga, la persona vuelve a tener su MetaTrader abierto. Sin
      // esperarlo: el resultado ya está y la reconexión tarda. Esperándolo, la
      // prueba seguía "en curso" unos 40 s después de terminar (PC, 20/12/2026).
      // Lo próximo que necesite MT5 espera esta reconexión en `conectado()`.
      this.reconectando = this.deps
        .conectar()
        .then(() => undefined)
        .catch((error: unknown) => {
          console.warn('[bots] no se pudo volver a abrir MetaTrader:', error instanceof Error ? error.message : error);
        })
        .finally(() => {
          this.reconectando = null;
        });
    }
  }

  private async enganchar(ficha: FichaBot, cuenta: string): Promise<unknown> {
    const { ruta, experts } = await this.carpetas();
    // Entre el cartel y el clic pudieron cambiar de cuenta en MetaTrader.
    const ahora = await this.cuentaOperable();
    if (String(ahora.cuentaActiva) !== cuenta) {
      throw new ErrorMt5(`Confirmaste la cuenta ${cuenta} y ahora está abierta la ${ahora.cuentaActiva}. No puse el bot.`);
    }
    // La cuenta va compilada y no en un .set: si MT5 no puede leer el .set
    // sigue con los valores por defecto y sólo lo dice en su log.
    const fuente = join(experts, `${ficha.nombre}.mq5`);
    // La traba de cuenta sigue: el bot sólo opera en la cuenta en que se puso.
    // La de demo se apaga en una cuenta real: Sergio pidió que opere en las dos
    // (19/12/2026). Lo que lo frena es la estrategia activa y el guardián.
    const soloDemo = ahora.demo === true ? 'true' : 'false';
    const codigo = (await leerTexto(fuente))
      .replace(/^(input long\s+InpCuenta\s*=\s*)\d+;/m, `$1${cuenta};`)
      .replace(/^(input bool\s+InpSoloDemo\s*=\s*)(true|false);/m, `$1${soloDemo};`);
    const parametros = parametrosDe(codigo);
    if (parametros['InpCuenta'] !== cuenta || parametros['InpSoloDemo'] !== soloDemo) {
      throw new ErrorMt5('El bot no tiene la traba de cuenta. Volvé a generarlo.');
    }
    const errores = await this.compilar(fuente, codigo);
    if (errores.length > 0) throw new ErrorMt5(`No compiló: ${errores.join('; ')}`);

    // Los resultados guardados eran de la cuenta anterior.
    const { enVivo: _anterior, ...sinVivo } = ficha;
    const archivoEstado = this.comun(ficha.nombre, '.estado.txt');
    await rm(this.comun(ficha.nombre, '.detener'), { force: true });
    await rm(archivoEstado, { force: true });
    const config = join(experts, 'operar.ini');
    await escribirUtf16(config, [
      '[Experts]',
      'AllowLiveTrading=1',
      'Enabled=1',
      '[StartUp]',
      `Expert=${CARPETA}\\${ficha.nombre}`,
      `Symbol=${ficha.simbolo}`,
      `Period=${ficha.temporalidad}`,
      '',
    ].join('\r\n'));
    try {
      await this.cerrarTodo(ruta);
      let falloAlLanzar: string | null = null;
      this.lanzar(ruta, config).termino.catch((error: unknown) => {
        falloAlLanzar = error instanceof Error ? error.message : String(error);
      });
      let datos: Record<string, string> | null = null;
      for (let i = 0; i < 90 && !datos?.['estado'] && !falloAlLanzar; i += 1) {
        await this.esperar(1000);
        datos = await leerPares(archivoEstado);
      }
      if (falloAlLanzar) throw new ErrorMt5(`No pude abrir MetaTrader 5: ${falloAlLanzar}`);
      if (!datos) throw new ErrorMt5('MetaTrader se abrió pero el bot no dio señales. Revisá la pestaña Expertos.');
      if (datos['estado'] !== 'operando') throw new ErrorMt5(`El bot no arrancó: ${datos['motivo'] || 'sin motivo'}`);
      const mal = [
        ...(datos['cuenta'] !== cuenta ? [`cuenta ${datos['cuenta']}`] : []),
        ...(datos['simbolo'] !== ficha.simbolo ? [`símbolo ${datos['simbolo']}`] : []),
        ...(ficha.lote !== undefined && Number(datos['lote']) !== ficha.lote ? [`lote ${datos['lote']}`] : []),
        ...(ficha.stopPuntos !== undefined && Number(datos['stop_puntos']) !== ficha.stopPuntos
          ? [`stop ${datos['stop_puntos']}`] : []),
        ...(ficha.tpPuntos !== undefined && Number(datos['tp_puntos']) !== ficha.tpPuntos
          ? [`take profit ${datos['tp_puntos']}`] : []),
      ];
      if (mal.length > 0) {
        await this.detener({ nombre: ficha.nombre });
        throw new ErrorMt5(`El bot arrancó con datos distintos a los que confirmaste (${mal.join(', ')}) y lo detuve.`);
      }
      const habilitado = datos['habilitado'] === 'si';
      await this.guardarFicha(experts, {
        ...sinVivo,
        operacion: {
          cuenta, servidor: datos['servidor'] ?? '', demo: datos['demo'] === 'si', desde: new Date().toISOString(),
        },
      });
      return {
        nombre: ficha.nombre,
        cuenta,
        demo: datos['demo'] === 'si',
        simbolo: datos['simbolo'],
        ...(ficha.lote !== undefined ? { lote: ficha.lote } : {}),
        puede_abrir_operaciones: habilitado,
        ...(habilitado
          ? {}
          : { aviso: 'El bot está en el gráfico pero MetaTrader no lo deja operar: prendé el botón Algo Trading.' }),
      };
    } finally {
      await this.deps.conectar();
    }
  }

  // --- piezas ---------------------------------------------------------------

  private lanzar(ruta: string, config: string): Lanzado {
    return (this.deps.lanzarTerminal ?? lanzarTerminalReal)(ruta, config);
  }

  private cerrarTerminal(ruta: string): Promise<boolean> {
    return (this.deps.cerrarTerminal ?? cerrarTerminalReal)(ruta);
  }

  private async cerrarTodo(ruta: string): Promise<void> {
    if (this.reconectando) await this.reconectando;
    // Primero el puente: si queda vivo, su próximo pedido vuelve a abrir MT5.
    this.deps.puente.cerrar();
    if (!(await this.cerrarTerminal(ruta))) {
      throw new ErrorMt5('MetaTrader 5 no se cerró. Fijate si tiene un cartel abierto, cerralo y probá de nuevo.');
    }
  }

  private async conectado(): Promise<void> {
    if (this.reconectando) await this.reconectando;
    if (await this.deps.puente.disponible()) return;
    const { conectado, detalle } = await this.deps.conectar();
    if (!conectado) throw new ErrorMt5(detalle);
  }

  /** La cuenta abierta, demo o real. Hace falta saber cuál es para la traba. */
  private async cuentaOperable(): Promise<EstadoMt5> {
    const cuenta = await this.deps.puente.estado();
    if (!cuenta.cuentaActiva) throw new ErrorMt5('MetaTrader 5 no tiene una cuenta abierta.');
    return cuenta;
  }

  /** Frena todos los bots que estén operando en este terminal. Lo usa el guardián. */
  async detenerTodos(): Promise<string[]> {
    const { experts } = await this.carpetas();
    const frenados: string[] = [];
    for (const nombre of await this.nombres(experts)) {
      if (!(await this.vivo(nombre))) continue;
      try {
        await this.detener({ nombre });
        frenados.push(nombre);
      } catch {
        // Uno que no contesta no frena a los otros; el guardián igual cierra sus posiciones.
      }
    }
    return frenados;
  }

  /** Las carpetas del terminal en uso; `origin.txt` dice de qué instalación es cada una. */
  private async carpetas(): Promise<{ ruta: string; datos: string; experts: string }> {
    const ruta = await this.deps.rutaTerminal();
    if (!ruta) throw new ErrorMt5('No encontré MetaTrader 5 instalado.');
    const instalacion = dirname(ruta).toLowerCase();
    for (const entrada of await readdir(this.deps.carpetaDatos, { withFileTypes: true })) {
      if (!entrada.isDirectory()) continue;
      const datos = join(this.deps.carpetaDatos, entrada.name);
      try {
        const origen = (await readFile(join(datos, 'origin.txt'), 'utf16le')).replace(/^\uFEFF/, '').trim();
        if (origen.toLowerCase() === instalacion) {
          return { ruta, datos, experts: join(datos, 'MQL5', 'Experts', CARPETA) };
        }
      } catch (error) {
        if (!noExiste(error)) throw error;
      }
    }
    throw new ErrorMt5('MetaTrader 5 todavía no se abrió nunca en esta PC. Abrilo una vez e iniciá sesión.');
  }

  private comun(nombre: string, extension: string): string {
    return join(this.deps.carpetaDatos, 'Common', 'Files', CARPETA, `${nombre}${extension}`);
  }

  private async compilar(fuente: string, codigo: string): Promise<string[]> {
    const { ruta } = await this.carpetas();
    const metaeditor = join(dirname(ruta), 'MetaEditor64.exe');
    const log = fuente.replace(/\.mq5$/, '.log');
    const ejecutable = fuente.replace(/\.mq5$/, '.ex5');
    await writeFile(fuente, codigo, 'utf8');
    // Sin borrar el anterior, un compilado viejo taparía un fallo nuevo.
    await rm(ejecutable, { force: true });
    await rm(log, { force: true });
    await (this.deps.compilar ?? compilarReal)(metaeditor, fuente, log);
    if (existsSync(ejecutable)) return [];
    const texto = await leerTexto(log);
    const errores = erroresDeCompilacion(texto);
    return errores.length > 0 ? errores : [`MetaEditor no generó el bot: ${texto.trim().split(/\r?\n/).at(-1) ?? ''}`];
  }

  private async nombres(experts: string): Promise<string[]> {
    const fin = '.ficha.json';
    try {
      return (await readdir(experts)).filter((f) => f.endsWith(fin)).map((f) => f.slice(0, -fin.length));
    } catch (error) {
      if (noExiste(error)) return [];
      throw error;
    }
  }

  private async ficha(experts: string, nombre: string): Promise<FichaBot> {
    try {
      return JSON.parse(await readFile(join(experts, `${nombre}.ficha.json`), 'utf8')) as FichaBot;
    } catch (error) {
      if (!noExiste(error)) throw error;
      const hay = await this.nombres(experts);
      throw new ErrorValidacion(
        `No hay ningún bot "${nombre}". ${hay.length ? `Los que hay: ${hay.join(', ')}.` : 'Primero generalo con trader_generar_ea.'}`,
      );
    }
  }

  private guardarFicha(experts: string, ficha: FichaBot): Promise<void> {
    return writeFile(join(experts, `${ficha.nombre}.ficha.json`), JSON.stringify(ficha, null, 2), 'utf8');
  }

  /** El último latido del bot si es reciente; null si no está corriendo. */
  private async vivo(nombre: string): Promise<Record<string, string> | null> {
    const archivo = this.comun(nombre, '.estado.txt');
    const datos = await leerPares(archivo);
    if (datos?.['estado'] !== 'operando') return null;
    return Date.now() - (await stat(archivo)).mtimeMs < LATIDO_VENCIDO_MS ? datos : null;
  }

  private async exigirNingunoOperando(experts: string): Promise<void> {
    for (const nombre of await this.nombres(experts)) {
      if (await this.vivo(nombre)) {
        throw new ErrorValidacion(
          `${nombre} está operando y para esto hay que reiniciar MetaTrader, que lo sacaría. Detenelo primero.`,
        );
      }
    }
  }

  /** Lo que MT5 anotó desde `inicio` sobre por qué no corrió la prueba. */
  private async motivoDelLog(datos: string, inicio: Date): Promise<string> {
    const dos = (n: number): string => String(n).padStart(2, '0');
    const hora = `${dos(inicio.getHours())}:${dos(inicio.getMinutes())}:${dos(inicio.getSeconds())}`;
    const dia = `${inicio.getFullYear()}${dos(inicio.getMonth() + 1)}${dos(inicio.getDate())}`;
    try {
      const lineas = (await leerTexto(join(datos, 'logs', `${dia}.log`)))
        .split(/\r?\n/)
        .map((l) => l.split('\t'))
        // Columnas: código, gravedad (0 = información), hora, origen, texto.
        .filter((c) => c.length >= 5 && c[1] !== '0' && c[2]! >= hora)
        .map((c) => c[4]!);
      return lineas.length > 0 ? lineas.slice(-4).join('; ') : 'el registro de MetaTrader no da ningún motivo';
    } catch (error) {
      return `no pude leer el registro de MetaTrader (${error instanceof Error ? error.message : String(error)})`;
    }
  }
}

/**
 * El código del EA: plano en `codigo`, o comprimido (gzip en base64) en
 * `codigo_gz`. El motor lo comprime porque un pedido por RPC no pasa de 15 KB y
 * el EA generado ya andaba por los 13 KB (20/12/2026).
 */
export function codigoDelPedido(args: Record<string, unknown>): string {
  const comprimido = args['codigo_gz'];
  if (typeof comprimido === 'string' && comprimido) {
    return gunzipSync(Buffer.from(comprimido, 'base64')).toString('utf8');
  }
  return String(args['codigo'] ?? '');
}
