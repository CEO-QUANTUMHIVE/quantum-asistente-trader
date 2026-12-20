/**
 * El supervisor de riesgo: la exposición sumada de todas las cuentas.
 *
 * Cada app (una por cuenta de MT5, en esta PC o en la otra) deja cada pocos
 * segundos una foto de su cuenta en una carpeta compartida: saldo, moneda y
 * cuánto se pierde en cada posición si salta su stop. El supervisor lee todas
 * las fotos frescas y suma, por moneda: riesgo total y riesgo por activo
 * ("US30" y "US30.cash" son el mismo), sobre el capital de todas las cuentas.
 *
 * Con un tope configurado:
 * - una orden nueva (asistente o replicador) que lo pase no sale;
 * - un EA nuevo no se pone si el total ya está en el tope;
 * - si las posiciones abiertas lo pasan (los EAs abren solos), avisa al
 *   celular y, si se configuró, frena los bots de esta cuenta. No cierra
 *   posiciones: eso lo hace el guardián con los límites de cada estrategia.
 *
 * Aditivo: sin topes configurados no hace nada. Se configura en
 * %LOCALAPPDATA%\QuantumTrader\supervisor.json o con variables
 * (QH_SUPERVISOR_*). La carpeta de fotos puede ser una compartida por la red
 * para que las dos PC se vean. Ninguna herramienta del modelo lo cambia.
 */

import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mismoActivo } from './limites-estrategia.js';

export interface PosicionExpuesta {
  ticket: number;
  simbolo: string;
  volumen: number;
  /** Plata que se pierde si salta el stop. null: sin stop o sin datos para medirlo. */
  riesgo: number | null;
}

export interface FotoCuenta {
  cuenta: string;
  demo: boolean;
  moneda: string;
  balance: number;
  equity: number;
  /** Epoch ms. */
  hora: number;
  posiciones: PosicionExpuesta[];
}

export interface ConfigSupervisor {
  /** % del capital total (todas las cuentas, misma moneda) en riesgo hasta los stops. */
  riesgoTotalMaxPct?: number;
  /** % del capital total en riesgo en un mismo activo. */
  riesgoPorActivoMaxPct?: number;
  /** Posiciones abiertas sumando todas las cuentas. */
  posicionesMax?: number;
  /** Si las posiciones abiertas pasan el tope: solo avisar, o además frenar los bots de esta cuenta. */
  alPasarse: 'avisar' | 'frenar_bots';
  /** Una foto más vieja que esto no cuenta (esa app está cerrada o colgada). */
  frescuraMs: number;
  carpeta: string;
}

export function configurado(c: ConfigSupervisor): boolean {
  return [c.riesgoTotalMaxPct, c.riesgoPorActivoMaxPct, c.posicionesMax].some((v) => Number(v) > 0);
}

function numero(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function leerConfigSupervisor(env: NodeJS.ProcessEnv, archivo: string, carpetaPorDefecto: string): ConfigSupervisor {
  let crudo: Record<string, unknown> = {};
  if (existsSync(archivo)) {
    try {
      crudo = JSON.parse(readFileSync(archivo, 'utf8')) as Record<string, unknown>;
    } catch {
      console.warn(`[supervisor-riesgo] ${archivo} no es JSON válido: no se usa`);
    }
  }
  const valor = (clave: string, variable: string) => env[variable] ?? crudo[clave];
  const alPasarse = String(valor('alPasarse', 'QH_SUPERVISOR_AL_PASARSE') ?? 'avisar');
  const config: ConfigSupervisor = {
    alPasarse: alPasarse === 'frenar_bots' ? 'frenar_bots' : 'avisar',
    frescuraMs: (numero(valor('frescuraSegundos', 'QH_SUPERVISOR_FRESCURA_S')) ?? 120) * 1000,
    carpeta: String(valor('carpeta', 'QH_SUPERVISOR_CARPETA') ?? '').trim() || carpetaPorDefecto,
  };
  const total = numero(valor('riesgoTotalMaxPct', 'QH_SUPERVISOR_RIESGO_TOTAL_PCT'));
  const activo = numero(valor('riesgoPorActivoMaxPct', 'QH_SUPERVISOR_RIESGO_ACTIVO_PCT'));
  const posiciones = numero(valor('posicionesMax', 'QH_SUPERVISOR_POSICIONES_MAX'));
  if (total) config.riesgoTotalMaxPct = total;
  if (activo) config.riesgoPorActivoMaxPct = activo;
  if (posiciones) config.posicionesMax = Math.floor(posiciones);
  return config;
}

/** Plata en riesgo hasta el stop. Un stop ya del lado de la ganancia no arriesga nada. */
export function riesgoDePosicion(p: {
  lado: 'compra' | 'venta';
  precioApertura: number;
  sl: number;
  volumen: number;
  punto: number;
  valorPunto: number;
}): number | null {
  if (!(p.sl > 0) || !(p.precioApertura > 0) || !(p.punto > 0) || !(p.valorPunto > 0)) return null;
  const distancia = p.lado === 'compra' ? p.precioApertura - p.sl : p.sl - p.precioApertura;
  return Math.max(0, distancia / p.punto) * p.valorPunto * p.volumen;
}

export interface Exposicion {
  moneda: string;
  capital: number;
  riesgo: number;
  riesgoPct: number;
  porActivo: Array<{ activo: string; riesgo: number; riesgoPct: number }>;
  posiciones: number;
  cuentas: string[];
  sinStop: Array<{ cuenta: string; ticket: number; simbolo: string }>;
}

export function exposicion(fotos: FotoCuenta[], ahora: number, frescuraMs: number): { porMoneda: Exposicion[]; viejas: string[] } {
  const frescas = fotos.filter((f) => ahora - f.hora <= frescuraMs);
  const viejas = fotos.filter((f) => ahora - f.hora > frescuraMs).map((f) => f.cuenta);
  const grupos = new Map<string, FotoCuenta[]>();
  for (const f of frescas) grupos.set(f.moneda, [...(grupos.get(f.moneda) ?? []), f]);
  const porMoneda: Exposicion[] = [];
  for (const [moneda, lista] of grupos) {
    // El capital es el balance: lo que se arriesga se mide contra lo depositado.
    const capital = lista.reduce((s, f) => s + Math.max(0, f.balance), 0);
    const activos: Array<{ activo: string; riesgo: number }> = [];
    const sinStop: Exposicion['sinStop'] = [];
    let riesgo = 0;
    let posiciones = 0;
    for (const f of lista) {
      for (const p of f.posiciones) {
        posiciones += 1;
        if (p.riesgo === null) {
          sinStop.push({ cuenta: f.cuenta, ticket: p.ticket, simbolo: p.simbolo });
          continue;
        }
        riesgo += p.riesgo;
        const grupo = activos.find((a) => mismoActivo(a.activo, p.simbolo));
        if (grupo) grupo.riesgo += p.riesgo;
        else activos.push({ activo: p.simbolo, riesgo: p.riesgo });
      }
    }
    const pct = (x: number) => (capital > 0 ? (x / capital) * 100 : 0);
    porMoneda.push({
      moneda,
      capital,
      riesgo,
      riesgoPct: pct(riesgo),
      porActivo: activos.map((a) => ({ ...a, riesgoPct: pct(a.riesgo) })).sort((a, b) => b.riesgo - a.riesgo),
      posiciones,
      cuentas: lista.map((f) => f.cuenta),
      sinStop,
    });
  }
  return { porMoneda, viejas };
}

const dos = (x: number) => x.toFixed(2);

/** Lo que pasa los topes, con una orden nueva sumada si viene. */
export function violaciones(
  expo: Exposicion[],
  config: ConfigSupervisor,
  nueva?: { simbolo: string; moneda: string; riesgo: number | null },
): string[] {
  if (!configurado(config)) return [];
  const salida: string[] = [];
  const posicionesTotales = expo.reduce((s, e) => s + e.posiciones, 0) + (nueva ? 1 : 0);
  if (config.posicionesMax && posicionesTotales > config.posicionesMax) {
    salida.push(`Supervisor: ${posicionesTotales} posiciones entre todas las cuentas, el tope es ${config.posicionesMax}.`);
  }
  const lista = nueva && !expo.some((e) => e.moneda === nueva.moneda)
    ? [...expo, { moneda: nueva.moneda, capital: 0, riesgo: 0, riesgoPct: 0, porActivo: [], posiciones: 0, cuentas: [], sinStop: [] }]
    : expo;
  for (const e of lista) {
    const suma = nueva && nueva.moneda === e.moneda ? (nueva.riesgo ?? 0) : 0;
    if (nueva && nueva.moneda === e.moneda && nueva.riesgo === null && (config.riesgoTotalMaxPct || config.riesgoPorActivoMaxPct)) {
      salida.push('Supervisor: no puedo medir el riesgo de la orden nueva (sin stop o sin valor del punto).');
    }
    if (e.capital <= 0) continue;
    const total = ((e.riesgo + suma) / e.capital) * 100;
    if (config.riesgoTotalMaxPct && total > config.riesgoTotalMaxPct) {
      salida.push(`Supervisor: riesgo total ${dos(total)}% del capital (${e.moneda}, ${e.cuentas.length} cuentas), el tope es ${config.riesgoTotalMaxPct}%.`);
    }
    if (config.riesgoPorActivoMaxPct) {
      const activos = e.porActivo.map((a) => ({ ...a }));
      if (nueva && suma > 0) {
        const grupo = activos.find((a) => mismoActivo(a.activo, nueva.simbolo));
        if (grupo) grupo.riesgo += suma;
        else activos.push({ activo: nueva.simbolo, riesgo: suma, riesgoPct: 0 });
      }
      for (const a of activos) {
        const pct = (a.riesgo / e.capital) * 100;
        if (pct > config.riesgoPorActivoMaxPct) {
          salida.push(`Supervisor: riesgo en ${a.activo} ${dos(pct)}% del capital (${e.moneda}), el tope por activo es ${config.riesgoPorActivoMaxPct}%.`);
        }
      }
    }
  }
  return salida;
}

/** Las fotos de las cuentas: un archivo JSON por cuenta en la carpeta. */
export class LibroExposicion {
  constructor(private readonly carpeta: string) {}

  async escribir(foto: FotoCuenta): Promise<void> {
    await mkdir(this.carpeta, { recursive: true });
    const nombre = `${foto.cuenta.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
    const temporal = join(this.carpeta, `.${nombre}.${process.pid}.tmp`);
    await writeFile(temporal, JSON.stringify(foto), 'utf8');
    await rename(temporal, join(this.carpeta, nombre));
  }

  async leer(): Promise<FotoCuenta[]> {
    let archivos: string[];
    try {
      archivos = await readdir(this.carpeta);
    } catch {
      return [];
    }
    const fotos: FotoCuenta[] = [];
    for (const a of archivos) {
      if (!a.endsWith('.json') || a.startsWith('.')) continue;
      try {
        const f = JSON.parse(await readFile(join(this.carpeta, a), 'utf8')) as FotoCuenta;
        if (f && typeof f.cuenta === 'string' && Array.isArray(f.posiciones)) fotos.push(f);
      } catch {
        // Un archivo a medio escribir o roto no tira abajo al supervisor.
      }
    }
    return fotos;
  }
}

export interface DependenciasSupervisor {
  config: ConfigSupervisor;
  libro: Pick<LibroExposicion, 'escribir' | 'leer'>;
  /** La foto de la cuenta de esta app; null si MT5 no está. */
  foto: () => Promise<FotoCuenta | null>;
  detenerBots?: () => Promise<void>;
  avisar?: (titulo: string, texto: string) => void;
  ahora?: () => number;
  intervaloMs?: number;
}

export interface Estado {
  activo: boolean;
  porMoneda: Exposicion[];
  viejas: string[];
  violaciones: string[];
  frenados?: boolean;
}

export class SupervisorRiesgo {
  private temporizador: ReturnType<typeof setInterval> | null = null;
  private ultimoAviso = '';
  private ultimo: Estado = { activo: false, porMoneda: [], viejas: [], violaciones: [] };

  constructor(private readonly deps: DependenciasSupervisor) {}

  get activo(): boolean {
    return configurado(this.deps.config);
  }

  iniciar(): void {
    if (this.temporizador || !this.activo) return;
    this.temporizador = setInterval(() => {
      void this.revisar().catch((error) => console.error('[supervisor-riesgo]', error instanceof Error ? error.message : error));
    }, this.deps.intervaloMs ?? 15_000);
  }

  detener(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
  }

  private ahora(): number {
    return this.deps.ahora ? this.deps.ahora() : Date.now();
  }

  /** Escribe la foto propia, lee las de todas y avisa o frena si se pasa. */
  async revisar(): Promise<Estado> {
    if (!this.activo) return this.ultimo;
    const propia = await this.deps.foto().catch(() => null);
    if (propia) await this.deps.libro.escribir(propia);
    const { porMoneda, viejas } = exposicion(await this.deps.libro.leer(), this.ahora(), this.deps.config.frescuraMs);
    const v = violaciones(porMoneda, this.deps.config);
    let frenados = false;
    const firma = v.join('|');
    if (v.length && firma !== this.ultimoAviso) {
      if (this.deps.config.alPasarse === 'frenar_bots' && this.deps.detenerBots) {
        await this.deps.detenerBots().catch(() => {});
        frenados = true;
      }
      this.deps.avisar?.(
        'Quantum Trader: exposición total arriba del tope',
        `${v.join(' ')}${frenados ? ' Frené los bots de esta cuenta.' : ' No entran órdenes ni EAs nuevos hasta que baje.'}`,
      );
    }
    this.ultimoAviso = firma;
    this.ultimo = { activo: true, porMoneda, viejas, violaciones: v, ...(frenados ? { frenados } : {}) };
    return this.ultimo;
  }

  /** Para servicio.ts: los motivos por los que esta orden no puede salir. */
  async violacionesParaOrden(nueva: { simbolo: string; moneda: string; riesgo: number | null }): Promise<string[]> {
    if (!this.activo) return [];
    const { porMoneda } = exposicion(await this.deps.libro.leer(), this.ahora(), this.deps.config.frescuraMs);
    return violaciones(porMoneda, this.deps.config, nueva);
  }

  /** Para poner un EA: si el total ya está en el tope o pasado, no entra otro. */
  async violacionesParaEA(): Promise<string[]> {
    if (!this.activo) return [];
    const { porMoneda } = exposicion(await this.deps.libro.leer(), this.ahora(), this.deps.config.frescuraMs);
    const c = this.deps.config;
    const salida = violaciones(porMoneda, c);
    for (const e of porMoneda) {
      if (c.riesgoTotalMaxPct && e.riesgoPct >= c.riesgoTotalMaxPct && !salida.some((s) => s.includes('riesgo total'))) {
        salida.push(`Supervisor: el riesgo total ya está en el tope (${dos(e.riesgoPct)}% de ${c.riesgoTotalMaxPct}%): no se pone otro EA.`);
      }
    }
    const posiciones = porMoneda.reduce((s, e) => s + e.posiciones, 0);
    if (c.posicionesMax && posiciones >= c.posicionesMax && !salida.some((s) => s.includes('posiciones'))) {
      salida.push(`Supervisor: ya hay ${posiciones} posiciones entre todas las cuentas (tope ${c.posicionesMax}): no se pone otro EA.`);
    }
    return salida;
  }

  estado(): Estado {
    return this.ultimo;
  }
}

/** La foto de esta cuenta, armada con el puente local de MT5. */
export function fotoDesdePuente(
  puente: { disponible(): Promise<boolean>; riesgo(simbolo: string): Promise<{
    cuenta: string; demo: boolean; moneda?: string; balance: number; equity: number;
    posiciones: Array<{ ticket: number; simbolo: string; volumen: number; sl?: number; precioApertura?: number; lado?: 'compra' | 'venta' }>;
  }>; simbolo(nombre: string): Promise<{ punto: number; valorPunto: number }> },
  monedaPorDefecto = 'USD',
): () => Promise<FotoCuenta | null> {
  const cache = new Map<string, { punto: number; valorPunto: number; hasta: number }>();
  return async () => {
    if (!(await puente.disponible())) return null;
    const datos = await puente.riesgo('');
    const posiciones: PosicionExpuesta[] = [];
    for (const p of datos.posiciones) {
      let ficha = cache.get(p.simbolo);
      if (!ficha || ficha.hasta < Date.now()) {
        try {
          const s = await puente.simbolo(p.simbolo);
          ficha = { punto: s.punto, valorPunto: s.valorPunto, hasta: Date.now() + 600_000 };
          cache.set(p.simbolo, ficha);
        } catch {
          ficha = undefined;
        }
      }
      const riesgo = ficha && p.lado && p.precioApertura
        ? riesgoDePosicion({ lado: p.lado, precioApertura: p.precioApertura, sl: Number(p.sl ?? 0), volumen: p.volumen, punto: ficha.punto, valorPunto: ficha.valorPunto })
        : null;
      posiciones.push({ ticket: p.ticket, simbolo: p.simbolo, volumen: p.volumen, riesgo });
    }
    return {
      cuenta: datos.cuenta, demo: datos.demo, moneda: datos.moneda || monedaPorDefecto,
      balance: datos.balance, equity: datos.equity, hora: Date.now(), posiciones,
    };
  };
}
