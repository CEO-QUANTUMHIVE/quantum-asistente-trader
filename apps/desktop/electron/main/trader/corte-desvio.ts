/**
 * Corte por desvío: saca del gráfico un EA en demo cuando lo que hace en vivo
 * se aleja de lo que prometió su backtest.
 *
 * Corre en el proceso principal, como el guardián, cada minuto. Por cada bot
 * que está operando compara sus operaciones cerradas en la cuenta (por número
 * mágico) con su última prueba en el probador de MT5:
 *
 * - acierto: binomial, con el acierto del backtest menos dos errores estándar
 *   (el backtest también es una muestra). Corta si es tan bajo que, rindiendo
 *   como el backtest, pasaría menos del `pAcierto` de las veces.
 * - racha de pérdidas: la más larga en vivo contra la probabilidad de verla en
 *   esa cantidad de operaciones con el acierto del backtest.
 * - pérdida media: la de vivo contra la del backtest (pérdida bruta sobre
 *   perdedoras, sale del neto y el factor de beneficio). Detecta stops que se
 *   corren, deslizamiento y costos que la prueba no tenía.
 * - drawdown: el de vivo contra el del backtest (no espera el mínimo de
 *   operaciones: una caída grande no espera).
 *
 * Al cruzar un umbral: pide al EA que se saque del gráfico (`detener`, que no
 * cierra la posición abierta: queda con su SL y su TP), anota por qué en
 * `corte-desvio.jsonl` y avisa por el canal de avisos. Nunca abre ni cierra
 * órdenes. En cuentas reales no hace nada salvo que la persona lo prenda en
 * `corte-desvio.json` (`cuentasReales: true`) o con `QH_CORTE_DESVIO_REALES=1`.
 *
 * La sombra de la fábrica no tiene EA que pausar: la juzga el motor
 * (`fabrica/circuito.py`, `revisar_sombra`), que ya la baja si se degrada.
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ResultadoTest } from './bots-mt5.js';
import type { ResultadoBot } from './mt5-local.js';

export interface ConfigCorteDesvio {
  activo: boolean;
  /** Sólo si la persona lo prende: actuar también sobre bots en cuentas reales. */
  cuentasReales: boolean;
  /** Operaciones cerradas en vivo antes de juzgar acierto, racha y pérdida media. */
  minOperaciones: number;
  /** Operaciones que tiene que tener el backtest para servir de referencia. */
  minOperacionesBacktest: number;
  pAcierto: number;
  pRacha: number;
  multiploPerdidaMedia: number;
  /** Perdedoras en vivo antes de juzgar la pérdida media. */
  minPerdidas: number;
  multiploDrawdown: number;
  /** Operaciones antes de juzgar el drawdown (0: no espera). */
  minOperacionesDrawdown: number;
  intervaloMs: number;
}

export const CONFIG_CORTE_POR_DEFECTO: ConfigCorteDesvio = {
  activo: true,
  cuentasReales: false,
  minOperaciones: 15,
  minOperacionesBacktest: 30,
  pAcierto: 0.05,
  pRacha: 0.01,
  multiploPerdidaMedia: 1.5,
  minPerdidas: 5,
  multiploDrawdown: 1.5,
  minOperacionesDrawdown: 0,
  intervaloMs: 60_000,
};

const NUMERICOS = [
  'minOperaciones', 'minOperacionesBacktest', 'pAcierto', 'pRacha', 'multiploPerdidaMedia',
  'minPerdidas', 'multiploDrawdown', 'minOperacionesDrawdown', 'intervaloMs',
] as const;

/** Archivo (si existe) y después variables de entorno, que pisan al archivo. */
export function leerConfigCorte(env: NodeJS.ProcessEnv, archivo?: string): ConfigCorteDesvio {
  const config: ConfigCorteDesvio = { ...CONFIG_CORTE_POR_DEFECTO };
  let crudo: Record<string, unknown> = {};
  if (archivo && existsSync(archivo)) {
    try {
      crudo = JSON.parse(readFileSync(archivo, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
    } catch (error) {
      console.warn(`[corte-desvio] no pude leer ${archivo}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (typeof crudo['activo'] === 'boolean') config.activo = crudo['activo'];
  if (typeof crudo['cuentasReales'] === 'boolean') config.cuentasReales = crudo['cuentasReales'];
  for (const clave of NUMERICOS) {
    const valor = Number(crudo[clave]);
    if (crudo[clave] !== undefined && Number.isFinite(valor) && valor >= 0) config[clave] = valor;
  }
  if (env['QH_CORTE_DESVIO'] === '0') config.activo = false;
  if (env['QH_CORTE_DESVIO_REALES'] === '1') config.cuentasReales = true;
  if (env['QH_CORTE_DESVIO_REALES'] === '0') config.cuentasReales = false;
  config.intervaloMs = Math.max(10_000, config.intervaloMs);
  return config;
}

// --- números ------------------------------------------------------------------

/** P(X <= k) con X binomial(n, p). */
export function colaBinomial(k: number, n: number, p: number): number {
  if (n <= 0) return 1;
  const q = Math.min(Math.max(p, 1e-9), 1 - 1e-9);
  let termino = (1 - q) ** n; // P(X = 0)
  let total = termino;
  for (let i = 1; i <= k; i += 1) {
    termino *= ((n - i + 1) / i) * (q / (1 - q));
    total += termino;
  }
  return Math.min(1, total);
}

/** P de que en `n` operaciones haya una racha de `k` o más pérdidas seguidas, perdiendo con prob `q`. */
export function probRacha(k: number, n: number, q: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  // estado: largo de la racha actual (0..k-1); sin llegar a k.
  let estados = new Array<number>(k).fill(0);
  estados[0] = 1;
  for (let i = 0; i < n; i += 1) {
    const siguiente = new Array<number>(k).fill(0);
    for (let j = 0; j < k; j += 1) {
      siguiente[0]! += estados[j]! * (1 - q);
      if (j + 1 < k) siguiente[j + 1]! += estados[j]! * q;
    }
    estados = siguiente;
  }
  return Math.min(1, Math.max(0, 1 - estados.reduce((a, b) => a + b, 0)));
}

function rachaMaxima(netos: number[]): number {
  let actual = 0;
  let maxima = 0;
  for (const neto of netos) {
    actual = neto < 0 ? actual + 1 : 0;
    maxima = Math.max(maxima, actual);
  }
  return maxima;
}

function caidaMaxima(netos: number[]): number {
  let acumulado = 0;
  let pico = 0;
  let caida = 0;
  for (const neto of netos) {
    acumulado += neto;
    pico = Math.max(pico, acumulado);
    caida = Math.max(caida, pico - acumulado);
  }
  return caida;
}

/** Pérdida bruta / perdedoras del backtest: neto = bruta ganada − bruta perdida, factor = ganada / perdida. */
export function perdidaMediaBacktest(test: ResultadoTest): number | null {
  const pf = test.factorBeneficio;
  if (pf === null || !(test.perdedoras > 0) || Math.abs(pf - 1) < 1e-6) return null;
  const perdidaBruta = test.gananciaNeta / (pf - 1);
  return perdidaBruta > 0 ? perdidaBruta / test.perdedoras : null;
}

// --- el juicio ------------------------------------------------------------------

export interface EnVivo {
  operaciones: number;
  ganadoras: number;
  neta: number;
  /** null: no se puede saber (sin detalle y con un corte anterior que separar). */
  drawdown: number | null;
  /** Netos de cada operación cerrada, en orden. null sin detalle del puente. */
  netos: number[] | null;
}

export interface Juicio {
  cortar: boolean;
  motivos: string[];
  /** Lo que no se pudo juzgar y por qué (pocas operaciones, sin detalle...). */
  pendientes: string[];
  metricas: Record<string, number | null>;
}

export function juzgarDesvio(test: ResultadoTest, vivo: EnVivo, config: ConfigCorteDesvio): Juicio {
  const motivos: string[] = [];
  const pendientes: string[] = [];
  const n = vivo.operaciones;
  const aciertoBt = test.operaciones > 0 ? test.ganadoras / test.operaciones : null;
  const perdidaMediaBt = perdidaMediaBacktest(test);
  const metricas: Record<string, number | null> = {
    operaciones: n,
    acierto: n > 0 ? round(vivo.ganadoras / n) : null,
    aciertoBacktest: aciertoBt === null ? null : round(aciertoBt),
    drawdown: vivo.drawdown,
    drawdownBacktest: test.drawdown,
    perdidaMediaBacktest: perdidaMediaBt === null ? null : round(perdidaMediaBt),
  };

  // drawdown: antes del mínimo, si así está configurado.
  if (vivo.drawdown !== null && n >= config.minOperacionesDrawdown) {
    const tope = config.multiploDrawdown * Math.max(test.drawdown, perdidaMediaBt === null ? 0 : 3 * perdidaMediaBt);
    metricas['drawdownTope'] = round(tope);
    if (tope > 0 && vivo.drawdown > tope) {
      motivos.push(
        `caída de ${fmt(vivo.drawdown)} ${test.moneda}, más de ${fmt(config.multiploDrawdown)} veces la del backtest (${fmt(test.drawdown)})`,
      );
    }
  } else if (vivo.drawdown === null) {
    pendientes.push('drawdown: sin el detalle por operación no se puede separar del corte anterior');
  }

  if (n < config.minOperaciones) {
    pendientes.push(`faltan ${config.minOperaciones - n} operaciones para juzgar acierto, racha y pérdida media`);
    return { cortar: motivos.length > 0, motivos, pendientes, metricas };
  }

  if (aciertoBt !== null && aciertoBt > 0) {
    const esperado = Math.max(0.01, aciertoBt - 2 * Math.sqrt((aciertoBt * (1 - aciertoBt)) / test.operaciones));
    const p = colaBinomial(vivo.ganadoras, n, esperado);
    metricas['pAcierto'] = round(p);
    if (p < config.pAcierto) {
      motivos.push(
        `acierto ${vivo.ganadoras}/${n} (${pct(vivo.ganadoras / n)}) muy por debajo del ${pct(aciertoBt)} del backtest (p=${p.toFixed(3)})`,
      );
    }
  }

  if (vivo.netos === null) {
    pendientes.push('racha y pérdida media: el puente no manda el detalle por operación (recompilar el puente)');
  } else {
    const racha = rachaMaxima(vivo.netos);
    metricas['racha'] = racha;
    if (aciertoBt !== null && aciertoBt < 1 && racha > 0) {
      const p = probRacha(racha, vivo.netos.length, 1 - aciertoBt);
      metricas['pRacha'] = round(p);
      if (p < config.pRacha) {
        motivos.push(`${racha} pérdidas seguidas: con el acierto del backtest pasa menos del ${pct(config.pRacha)} de las veces (p=${p.toFixed(3)})`);
      }
    }
    const perdidas = vivo.netos.filter((x) => x < 0).map((x) => -x);
    if (perdidas.length > 0) metricas['perdidaMedia'] = round(perdidas.reduce((a, b) => a + b, 0) / perdidas.length);
    if (perdidaMediaBt !== null && perdidas.length >= config.minPerdidas) {
      const media = metricas['perdidaMedia']!;
      if (media > config.multiploPerdidaMedia * perdidaMediaBt) {
        motivos.push(
          `pérdida media de ${fmt(media)} ${test.moneda}, más de ${fmt(config.multiploPerdidaMedia)} veces la del backtest (${fmt(perdidaMediaBt)})`,
        );
      }
    } else if (perdidaMediaBt !== null) {
      pendientes.push(`pérdida media: faltan ${config.minPerdidas - perdidas.length} perdedoras`);
    }
  }
  return { cortar: motivos.length > 0, motivos, pendientes, metricas };
}

function round(x: number): number {
  return Math.round(x * 10_000) / 10_000;
}

function fmt(x: number): string {
  return String(Math.round(x * 100) / 100);
}

function pct(x: number): string {
  return `${Math.round(x * 1000) / 10}%`;
}

// --- el vigilante ----------------------------------------------------------------

/** Lo que devuelve `BotsMt5.estado()` de cada bot, lo que hace falta acá. */
export interface BotEnEstado {
  nombre: string;
  magico?: number;
  operando: boolean;
  cuenta?: string;
  demo?: boolean;
  ultimoTest?: ResultadoTest;
}

export interface CorteRegistrado {
  cuando: string;
  nombre: string;
  cuenta: string;
  demo: boolean;
  motivos: string[];
  metricas: Record<string, number | null>;
  /** Para no volver a juzgar lo mismo si la persona lo vuelve a poner. */
  base: { operaciones: number; ganadoras: number; neta: number; ultimaPosicion: number | null };
  pausado: boolean;
  error?: string;
}

export interface DependenciasCorte {
  bots: {
    estado(): Promise<unknown>;
    detener(args: Record<string, unknown>): Promise<unknown>;
    enCurso(): string | null;
  };
  puente: {
    disponible(): Promise<boolean>;
    resultados(magicos: number[], detalle?: boolean): Promise<{ cuenta: string; resultados: Record<string, ResultadoBot> }>;
  };
  config: ConfigCorteDesvio;
  /** corte-desvio.jsonl: un renglón por corte, con motivos y números. */
  archivoRegistro: string;
  avisar?: (titulo: string, cuerpo: string) => void;
}

export interface Revision {
  estado: 'apagado' | 'ocupado' | 'sin_mt5' | 'revisado';
  cortados: CorteRegistrado[];
  juzgados: Array<{ nombre: string; juicio: Juicio }>;
}

export class CorteDesvio {
  private temporizador: ReturnType<typeof setInterval> | null = null;
  private revisando = false;

  constructor(private readonly deps: DependenciasCorte) {}

  iniciar(): void {
    if (this.temporizador || !this.deps.config.activo) return;
    this.temporizador = setInterval(() => {
      void this.revisar().catch((error) => {
        console.error('[corte-desvio]', error instanceof Error ? error.message : error);
      });
    }, this.deps.config.intervaloMs);
  }

  detener(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
  }

  async revisar(): Promise<Revision> {
    const vacio = (estado: Revision['estado']): Revision => ({ estado, cortados: [], juzgados: [] });
    if (!this.deps.config.activo) return vacio('apagado');
    if (this.revisando) return vacio('ocupado');
    this.revisando = true;
    try {
      // Con una prueba en curso MetaTrader está cerrado: preguntarle lo abriría.
      if (this.deps.bots.enCurso()) return vacio('ocupado');
      const { bots } = (await this.deps.bots.estado()) as { bots?: BotEnEstado[] };
      const candidatos = (bots ?? []).filter(
        (b) => b.operando && b.magico !== undefined && b.ultimoTest && b.ultimoTest.operaciones >= this.deps.config.minOperacionesBacktest
          && (b.demo === true || this.deps.config.cuentasReales),
      );
      if (candidatos.length === 0) return vacio('revisado');
      if (!(await this.deps.puente.disponible())) return vacio('sin_mt5');
      const { cuenta, resultados } = await this.deps.puente.resultados(candidatos.map((b) => b.magico!), true);
      const anteriores = await this.leerRegistro();
      const revision: Revision = { estado: 'revisado', cortados: [], juzgados: [] };
      for (const bot of candidatos) {
        if (bot.cuenta && bot.cuenta !== cuenta) continue;
        const crudo = resultados[String(bot.magico)];
        if (!crudo) continue;
        const ultimoCorte = anteriores.filter((c) => c.nombre === bot.nombre && c.cuenta === cuenta && c.pausado).at(-1);
        const vivo = desdeElCorte(crudo, ultimoCorte);
        const juicio = juzgarDesvio(bot.ultimoTest!, vivo, this.deps.config);
        revision.juzgados.push({ nombre: bot.nombre, juicio });
        if (!juicio.cortar) continue;
        revision.cortados.push(await this.cortar(bot, cuenta, crudo, juicio));
      }
      return revision;
    } finally {
      this.revisando = false;
    }
  }

  private async cortar(bot: BotEnEstado, cuenta: string, crudo: ResultadoBot, juicio: Juicio): Promise<CorteRegistrado> {
    let pausado = false;
    let error: string | undefined;
    try {
      await this.deps.bots.detener({ nombre: bot.nombre });
      pausado = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const registro: CorteRegistrado = {
      cuando: new Date().toISOString(),
      nombre: bot.nombre,
      cuenta,
      demo: bot.demo === true,
      motivos: juicio.motivos,
      metricas: juicio.metricas,
      base: {
        operaciones: crudo.operaciones,
        ganadoras: crudo.ganadoras,
        neta: crudo.neta,
        ultimaPosicion: crudo.detalle?.at(-1)?.[0] ?? null,
      },
      pausado,
      ...(error ? { error } : {}),
    };
    try {
      await mkdir(dirname(this.deps.archivoRegistro), { recursive: true });
      await appendFile(this.deps.archivoRegistro, `${JSON.stringify(registro)}\n`, 'utf8');
    } catch (e) {
      console.error('[corte-desvio] no pude anotar el corte:', e instanceof Error ? e.message : e);
    }
    const tipo = bot.demo === true ? 'demo' : 'REAL';
    console.warn(`[corte-desvio] ${bot.nombre} (cuenta ${cuenta}, ${tipo}): ${juicio.motivos.join('; ')}${error ? ` | no se detuvo: ${error}` : ''}`);
    this.deps.avisar?.(
      pausado ? `Bot ${bot.nombre} pausado por desvío` : `Bot ${bot.nombre}: NO pude pausarlo`,
      `Cuenta ${cuenta} (${tipo}). Se aleja de su backtest: ${juicio.motivos.join('; ')}.`
        + (pausado
          ? ' Lo saqué del gráfico; si tenía una posición abierta, sigue con su SL y su TP.'
          : ` ${error} Sacalo a mano del gráfico en MetaTrader 5.`),
    );
    return registro;
  }

  private async leerRegistro(): Promise<CorteRegistrado[]> {
    try {
      return (await readFile(this.deps.archivoRegistro, 'utf8'))
        .split('\n')
        .filter((l) => l.trim())
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as CorteRegistrado];
          } catch {
            return [];
          }
        });
    } catch {
      return [];
    }
  }
}

/** Lo de vivo que vino después del último corte (si la persona volvió a poner el bot). */
export function desdeElCorte(crudo: ResultadoBot, corte: CorteRegistrado | undefined): EnVivo {
  if (crudo.detalle) {
    let filas = crudo.detalle;
    if (corte?.base.ultimaPosicion != null) {
      const i = filas.findIndex(([posicion]) => posicion === corte.base.ultimaPosicion);
      // Si ya no está en la ventana del puente, todas las que hay son nuevas.
      filas = i >= 0 ? filas.slice(i + 1) : filas.filter(([posicion]) => posicion > corte.base.ultimaPosicion!);
    }
    const netos = filas.map(([, neto]) => neto);
    // Sin corte previo, el agregado del puente cubre toda la historia (la ventana se corta en 500).
    if (!corte) {
      return { operaciones: crudo.operaciones, ganadoras: crudo.ganadoras, neta: crudo.neta, drawdown: crudo.drawdown, netos };
    }
    return {
      operaciones: netos.length,
      ganadoras: netos.filter((x) => x > 0).length,
      neta: netos.reduce((a, b) => a + b, 0),
      drawdown: caidaMaxima(netos),
      netos,
    };
  }
  if (!corte) {
    return { operaciones: crudo.operaciones, ganadoras: crudo.ganadoras, neta: crudo.neta, drawdown: crudo.drawdown, netos: null };
  }
  return {
    operaciones: Math.max(0, crudo.operaciones - corte.base.operaciones),
    ganadoras: Math.max(0, crudo.ganadoras - corte.base.ganadoras),
    neta: crudo.neta - corte.base.neta,
    drawdown: null,
    netos: null,
  };
}
