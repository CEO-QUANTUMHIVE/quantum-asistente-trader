/**
 * Los límites de riesgo de la estrategia activa, hechos cumplir en código.
 *
 * Pedido de Sergio (19/12/2026): nada de riesgo fijo en el código. Riesgo por
 * operación, drawdown, lote, stop, objetivo, horario y activos salen de la
 * estrategia que aprendió cada trader. Lo que sí es código es la traba: antes
 * de mandar una orden se miden los límites de la estrategia activa contra la
 * cuenta real del terminal, y si alguno se pasa la orden no sale. El modelo no
 * puede saltearla porque no pasa por el prompt.
 *
 * Sin estrategia activa no hay límites que cumplir: la orden sale y la
 * respuesta lo dice. Un límite puesto que no se puede medir (falta el stop,
 * MT5 no devolvió el saldo) frena la orden: con plata real, no saber es no.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface VentanaHoraria {
  /** "HH:MM", inclusive. */
  desde: string;
  /** "HH:MM", exclusive. Si es menor que desde, cruza la medianoche. */
  hasta: string;
  /** Zona IANA, por ejemplo America/New_York. Sin zona, la de la PC. */
  zona?: string;
}

export interface LimitesEstrategia {
  /** % del saldo que puede perderse si salta el stop. */
  riesgoPorOperacionPct?: number;
  /** % del saldo de inicio del día que puede perderse en el día, contando lo abierto. */
  perdidaDiariaMaxPct?: number;
  /** % de `balanceReferencia` que puede perderse en total (cuentas de fondeo). */
  drawdownMaxPct?: number;
  /** Saldo inicial de la cuenta para medir el drawdown. Sin esto, el primero que se vio. */
  balanceReferencia?: number;
  loteMaximo?: number;
  operacionesMaxDia?: number;
  stopLossObligatorio?: boolean;
  /** Beneficio sobre riesgo mínimo: 2 es 1 a 2. */
  ratioMinimo?: number;
  /** Ventanas en que se puede abrir. Vacío o ausente: a cualquier hora. */
  horario?: VentanaHoraria[];
}

export interface ReglaPorActivo extends LimitesEstrategia {
  activo: string;
}

/** Lo que la estrategia guarda: límites generales y ajustes por activo. */
export interface ConfiguracionLimites {
  activos: string[];
  limites: LimitesEstrategia;
  porActivo: ReglaPorActivo[];
}

export interface DatosCuenta {
  balance: number;
  equity: number;
  resultadoCerradoHoy: number;
  operacionesHoy: number;
  /** Plata por punto y por lote del símbolo. */
  valorPunto: number;
  punto: number;
  bid: number;
  ask: number;
}

export interface OrdenAEvaluar {
  simbolo: string;
  lado: 'compra' | 'venta';
  cantidad: number;
  precio?: number;
  stopLoss?: number;
  takeProfit?: number;
}

export interface Evaluacion {
  permitida: boolean;
  estrategia: string | null;
  violaciones: string[];
  /** Lo medido, para que el modelo y la bitácora lo puedan decir. */
  medido: Record<string, number>;
}

const CLAVES_NUMERICAS = [
  'riesgoPorOperacionPct',
  'perdidaDiariaMaxPct',
  'drawdownMaxPct',
  'balanceReferencia',
  'loteMaximo',
  'operacionesMaxDia',
  'ratioMinimo',
] as const;

function numeroOpcional(valor: unknown): number | undefined {
  if (valor === undefined || valor === null || valor === '') return undefined;
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : undefined;
}

const HORA = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function normalizarVentanas(valor: unknown): VentanaHoraria[] | undefined {
  if (!Array.isArray(valor)) return undefined;
  const ventanas = valor
    .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    .map((v) => ({
      desde: String(v['desde'] ?? '').trim(),
      hasta: String(v['hasta'] ?? '').trim(),
      ...(String(v['zona'] ?? '').trim() ? { zona: String(v['zona']).trim() } : {}),
    }))
    .filter((v) => HORA.test(v.desde) && HORA.test(v.hasta));
  return ventanas.length ? ventanas : undefined;
}

/** Limpia lo que vino del modelo: lo que no es un número positivo no es un límite. */
export function normalizarLimites(valor: unknown): LimitesEstrategia {
  const crudo = (valor && typeof valor === 'object' ? valor : {}) as Record<string, unknown>;
  const limites: LimitesEstrategia = {};
  for (const clave of CLAVES_NUMERICAS) {
    const numero = numeroOpcional(crudo[clave]);
    if (numero !== undefined) limites[clave] = numero;
  }
  if (crudo['stopLossObligatorio'] === true) limites.stopLossObligatorio = true;
  const horario = normalizarVentanas(crudo['horario']);
  if (horario) limites.horario = horario;
  return limites;
}

export function configuracionDeEstrategia(datos: Record<string, unknown> | undefined): ConfiguracionLimites {
  const activos = Array.isArray(datos?.['activos']) ? (datos!['activos'] as unknown[]).map(String).filter(Boolean) : [];
  const porActivo = Array.isArray(datos?.['limitesPorActivo'])
    ? (datos!['limitesPorActivo'] as unknown[])
        .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
        .map((r) => ({ activo: String(r['activo'] ?? '').trim(), ...normalizarLimites(r) }))
        .filter((r) => r.activo)
    : [];
  return { activos, limites: normalizarLimites(datos?.['limites']), porActivo };
}

/** "US30" en la estrategia cubre "US30.cash" del bróker, y al revés. */
export function mismoActivo(a: string, b: string): boolean {
  const x = a.trim().toUpperCase();
  const y = b.trim().toUpperCase();
  if (!x || !y) return false;
  if (x === y) return true;
  const [corto, largo] = x.length <= y.length ? [x, y] : [y, x];
  if (corto.length < 3 || !largo.startsWith(corto)) return false;
  // Sufijo del bróker: ".cash", "m", "-ECN". Un dígito no: US30 no es US300.
  const sufijo = largo.slice(corto.length);
  return sufijo.length <= 6 && !/^\d/.test(sufijo);
}

/** Los límites generales, pisados por los del activo de la orden si los hay. */
export function limitesParaActivo(config: ConfiguracionLimites, simbolo: string): LimitesEstrategia {
  const regla = config.porActivo.find((r) => mismoActivo(r.activo, simbolo));
  if (!regla) return config.limites;
  const { activo: _activo, ...propios } = regla;
  return { ...config.limites, ...propios };
}

function minutosEnZona(ahora: Date, zona?: string): number {
  const partes = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(zona ? { timeZone: zona } : {}),
  }).formatToParts(ahora);
  const h = Number(partes.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(partes.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

function aMinutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number);
  return h! * 60 + m!;
}

export function dentroDelHorario(ventanas: VentanaHoraria[], ahora: Date): boolean {
  return ventanas.some((v) => {
    let actual: number;
    try {
      actual = minutosEnZona(ahora, v.zona);
    } catch {
      return false; // zona inválida: no se puede saber, no se abre
    }
    const desde = aMinutos(v.desde);
    const hasta = aMinutos(v.hasta);
    return desde <= hasta ? actual >= desde && actual < hasta : actual >= desde || actual < hasta;
  });
}

const redondear = (n: number) => Math.round(n * 100) / 100;

/**
 * Mide una orden contra los límites. Pura: no lee archivos ni MT5, así se
 * prueba sin terminal. `cuenta` null significa que MT5 no devolvió los datos.
 */
export function evaluarLimites(args: {
  estrategia: string | null;
  config: ConfiguracionLimites | null;
  orden: OrdenAEvaluar;
  cuenta: DatosCuenta | null;
  balanceReferencia?: number;
  ahora: Date;
}): Evaluacion {
  const { estrategia, config, orden, cuenta, ahora } = args;
  const violaciones: string[] = [];
  const medido: Record<string, number> = {};
  if (!estrategia || !config) return { permitida: true, estrategia: null, violaciones, medido };

  const limites = limitesParaActivo(config, orden.simbolo);
  const sinDatos = (limite: string) => violaciones.push(`${limite}: MT5 no devolvió el saldo ni el precio, no se puede medir.`);

  if (config.activos.length && !config.activos.some((a) => mismoActivo(a, orden.simbolo))) {
    violaciones.push(`${orden.simbolo} no está entre los activos de la estrategia (${config.activos.join(', ')}).`);
  }
  if (limites.horario?.length && !dentroDelHorario(limites.horario, ahora)) {
    const texto = limites.horario.map((v) => `${v.desde}-${v.hasta}${v.zona ? ` ${v.zona}` : ''}`).join(', ');
    violaciones.push(`Fuera del horario de la estrategia (${texto}).`);
  }
  if (limites.loteMaximo !== undefined && orden.cantidad > limites.loteMaximo) {
    violaciones.push(`Lote ${orden.cantidad} mayor que el máximo de la estrategia (${limites.loteMaximo}).`);
  }
  if (limites.stopLossObligatorio && !orden.stopLoss) {
    violaciones.push('La estrategia exige stop loss y la orden no lo tiene.');
  }
  if (limites.operacionesMaxDia !== undefined) {
    if (!cuenta) sinDatos('Operaciones por día');
    else if (cuenta.operacionesHoy + 1 > limites.operacionesMaxDia) {
      violaciones.push(`Ya hubo ${cuenta.operacionesHoy} operaciones hoy; la estrategia permite ${limites.operacionesMaxDia}.`);
    }
  }

  const entrada = orden.precio ?? (cuenta ? (orden.lado === 'compra' ? cuenta.ask : cuenta.bid) : undefined);
  let riesgo: number | undefined;
  if (entrada !== undefined && orden.stopLoss && cuenta && cuenta.punto > 0 && cuenta.valorPunto > 0) {
    const stopDelLadoCorrecto = orden.lado === 'compra' ? orden.stopLoss < entrada : orden.stopLoss > entrada;
    if (!stopDelLadoCorrecto) violaciones.push('El stop loss está del lado equivocado del precio de entrada.');
    riesgo = (Math.abs(entrada - orden.stopLoss) / cuenta.punto) * cuenta.valorPunto * orden.cantidad;
    medido['riesgoPlata'] = redondear(riesgo);
    medido['riesgoPct'] = redondear((riesgo / cuenta.balance) * 100);
  }

  if (limites.ratioMinimo !== undefined) {
    if (entrada === undefined || !orden.stopLoss || !orden.takeProfit) {
      violaciones.push(`La estrategia pide un beneficio de al menos ${limites.ratioMinimo} veces el riesgo y faltan stop o take profit para medirlo.`);
    } else {
      const ratio = Math.abs(orden.takeProfit - entrada) / Math.abs(entrada - orden.stopLoss);
      medido['ratio'] = redondear(ratio);
      if (ratio + 1e-9 < limites.ratioMinimo) {
        violaciones.push(`Beneficio/riesgo ${redondear(ratio)} menor que el mínimo de la estrategia (${limites.ratioMinimo}).`);
      }
    }
  }

  if (limites.riesgoPorOperacionPct !== undefined) {
    if (!orden.stopLoss) violaciones.push('Sin stop loss no se puede medir el riesgo por operación de la estrategia.');
    else if (riesgo === undefined || !cuenta) sinDatos('Riesgo por operación');
    else if (riesgo > (limites.riesgoPorOperacionPct / 100) * cuenta.balance + 1e-9) {
      violaciones.push(
        `Arriesga ${redondear(riesgo)} (${medido['riesgoPct']}% del saldo); la estrategia permite ${limites.riesgoPorOperacionPct}%.`,
      );
    }
  }

  if (limites.perdidaDiariaMaxPct !== undefined) {
    if (!cuenta) sinDatos('Pérdida diaria');
    else {
      const inicioDia = cuenta.balance - cuenta.resultadoCerradoHoy;
      const resultadoDia = cuenta.equity - inicioDia;
      const tope = (limites.perdidaDiariaMaxPct / 100) * inicioDia;
      medido['resultadoDia'] = redondear(resultadoDia);
      if (riesgo === undefined && !orden.stopLoss) {
        violaciones.push('Sin stop loss no se puede saber si la operación respeta la pérdida diaria de la estrategia.');
      } else if (resultadoDia - (riesgo ?? 0) < -tope - 1e-9) {
        violaciones.push(
          `Hoy va ${redondear(resultadoDia)}; con el stop de esta orden podría pasar la pérdida diaria de ${limites.perdidaDiariaMaxPct}% (${redondear(tope)}).`,
        );
      }
    }
  }

  if (limites.drawdownMaxPct !== undefined) {
    const referencia = limites.balanceReferencia ?? args.balanceReferencia;
    if (!cuenta || referencia === undefined) sinDatos('Drawdown máximo');
    else {
      const piso = referencia * (1 - limites.drawdownMaxPct / 100);
      medido['pisoDrawdown'] = redondear(piso);
      if (riesgo === undefined && !orden.stopLoss) {
        violaciones.push('Sin stop loss no se puede saber si la operación respeta el drawdown máximo de la estrategia.');
      } else if (cuenta.equity - (riesgo ?? 0) < piso - 1e-9) {
        violaciones.push(
          `Con el stop de esta orden la cuenta podría bajar de ${redondear(piso)}, el piso del drawdown de ${limites.drawdownMaxPct}%.`,
        );
      }
    }
  }

  return { permitida: violaciones.length === 0, estrategia, violaciones, medido };
}

export interface EstadoCuentaGuardian {
  balance: number;
  equity: number;
  resultadoCerradoHoy: number;
}

/**
 * Lo que mira el guardián cada pocos segundos: si la cuenta ya pasó la pérdida
 * diaria o el piso del drawdown de la estrategia activa. Sin esos dos límites
 * no hay nada que vigilar. Pura, para probarla sin terminal.
 */
export function motivoParaFrenar(
  limites: LimitesEstrategia,
  cuenta: EstadoCuentaGuardian,
  balanceReferencia: number | undefined,
): { motivo: string; permanente: boolean } | null {
  if (limites.drawdownMaxPct !== undefined) {
    const referencia = limites.balanceReferencia ?? balanceReferencia;
    if (referencia !== undefined) {
      const piso = referencia * (1 - limites.drawdownMaxPct / 100);
      if (cuenta.equity <= piso + 1e-9) {
        return {
          motivo: `La equity (${redondear(cuenta.equity)}) llegó al piso del drawdown de ${limites.drawdownMaxPct}% (${redondear(piso)}).`,
          permanente: true,
        };
      }
    }
  }
  if (limites.perdidaDiariaMaxPct !== undefined) {
    const inicioDia = cuenta.balance - cuenta.resultadoCerradoHoy;
    const resultadoDia = cuenta.equity - inicioDia;
    const tope = (limites.perdidaDiariaMaxPct / 100) * inicioDia;
    if (resultadoDia <= -tope + 1e-9) {
      return {
        motivo: `La pérdida del día (${redondear(resultadoDia)}) llegó al límite de ${limites.perdidaDiariaMaxPct}% (${redondear(tope)}).`,
        permanente: false,
      };
    }
  }
  return null;
}

interface Congelamiento {
  /** Día del servidor del bróker, AAAA-MM-DD: el congelamiento vence al cambiar. */
  dia: string;
  motivo: string;
  /** Si fue por drawdown no vence con el día: la cuenta quedó bajo el piso. */
  permanente?: boolean;
}

interface DatosAlmacen {
  estrategiaActiva: string | null;
  /** Primer saldo visto de cada cuenta, para el drawdown cuando la estrategia no da uno. */
  referencias: Record<string, number>;
  /** Cuentas que el guardián frenó, por login. Ninguna herramienta del modelo lo borra. */
  congeladas: Record<string, Congelamiento>;
}

/** La estrategia activa y los saldos de referencia, en un archivo por trader. */
/**
 * La estrategia activa va con el perfil del trader; los saldos de referencia
 * y los congelamientos van con la cuenta de MT5, en un archivo común a todos
 * los perfiles: cambiar de perfil no descongela una cuenta frenada.
 */
export class AlmacenLimites {
  private readonly archivoPerfil: string;
  private readonly archivoCuentas: string;

  constructor(archivoPerfil: string, archivoCuentas: string = archivoPerfil) {
    this.archivoPerfil = archivoPerfil;
    this.archivoCuentas = archivoCuentas;
  }

  private async leer(archivo: string): Promise<DatosAlmacen> {
    try {
      const datos = JSON.parse(await readFile(archivo, 'utf8')) as Partial<DatosAlmacen>;
      return {
        estrategiaActiva: typeof datos.estrategiaActiva === 'string' ? datos.estrategiaActiva : null,
        referencias: datos.referencias && typeof datos.referencias === 'object' ? datos.referencias : {},
        congeladas: datos.congeladas && typeof datos.congeladas === 'object' ? datos.congeladas : {},
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { estrategiaActiva: null, referencias: {}, congeladas: {} };
      throw error;
    }
  }

  private async escribir(archivo: string, datos: DatosAlmacen): Promise<void> {
    await mkdir(dirname(archivo), { recursive: true });
    const temporal = `${archivo}.${process.pid}.tmp`;
    await writeFile(temporal, JSON.stringify(datos, null, 2), 'utf8');
    await rename(temporal, archivo);
  }

  async estrategiaActiva(): Promise<string | null> {
    return (await this.leer(this.archivoPerfil)).estrategiaActiva;
  }

  async activar(nombre: string | null): Promise<void> {
    const datos = await this.leer(this.archivoPerfil);
    await this.escribir(this.archivoPerfil, { ...datos, estrategiaActiva: nombre });
  }

  /** El guardián frena la cuenta por el resto del día del bróker (o para siempre, si fue drawdown). */
  async congelar(cuenta: string, dia: string, motivo: string, permanente = false): Promise<void> {
    const datos = await this.leer(this.archivoCuentas);
    await this.escribir(this.archivoCuentas, {
      ...datos,
      congeladas: { ...datos.congeladas, [cuenta]: { dia, motivo, ...(permanente ? { permanente } : {}) } },
    });
  }

  /** El motivo si la cuenta está frenada hoy; null si no. `dia` es el del servidor. */
  async congelada(cuenta: string, dia: string): Promise<string | null> {
    const registro = (await this.leer(this.archivoCuentas)).congeladas[cuenta];
    if (!registro) return null;
    return registro.permanente || registro.dia === dia ? registro.motivo : null;
  }

  /** Devuelve el saldo de referencia de la cuenta y, si no había, guarda el actual. */
  async referencia(cuenta: string, balanceActual: number): Promise<number> {
    const datos = await this.leer(this.archivoCuentas);
    const guardada = datos.referencias[cuenta];
    if (typeof guardada === 'number' && guardada > 0) return guardada;
    await this.escribir(this.archivoCuentas, { ...datos, referencias: { ...datos.referencias, [cuenta]: balanceActual } });
    return balanceActual;
  }
}
