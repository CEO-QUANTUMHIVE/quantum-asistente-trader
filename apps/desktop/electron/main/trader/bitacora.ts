/**
 * Bitácora de trading — el diario con los días ganadores y perdedores.
 *
 * **El diario es del programa y vive en esta máquina.** Cada vez que MT5
 * conecta, lo que devuelve el historial se va guardando acá, operación por
 * operación; entre conexión y conexión el calendario se arma con lo guardado.
 * La bitácora no depende del terminal para existir: sólo para actualizarse.
 *
 * MT5 sigue siendo la verdad de los números. Por eso la regla de merge:
 * - lo que MT5 trae ahora manda sobre lo que había guardado (si corrigió un
 *   profit, se guarda la corrección);
 * - lo que MT5 ya no trae **no se borra**: el terminal recorta historial y un
 *   día que desaparece de su lista no deja de haber pasado. Si se perdiera, el
 *   diario diría que no operaste.
 *
 * ¿Por qué no leerlo siempre del terminal y listo? Porque el reclamo es real:
 * un diario que desaparece cuando apagás la plataforma no es un diario. La
 * divergencia que esto abre se cubre con dos cosas: el merge de arriba (MT5
 * manda en lo que trae) y el sello `momentoLectura` (qué tan viejo está lo que
 * se muestra cuando el terminal no contesta).
 *
 * Si MT5 no responde y no hay nada guardado todavía, el error se propaga tal
 * cual — "MT5 no responde", nunca "sin operaciones". Un fallo tapado se ve
 * igual que un sistema sano: es la regla de oro de este repo.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { mensajeDeError } from '../errores-rpc.js';
import { nombreSeguro } from './memoria.js';
import {
  LIMITES_PSICOTRADING,
  detectarPatrones,
  estadisticaPorEmocion,
  juntarEmociones,
  validarCheckin,
  type CheckinSesion,
  type EmocionRegistrada,
  type EstadisticaEmocion,
  type OpcionesPatrones,
  type PatronDetectado,
} from './psicotrading.js';

/** Fila cruda tal cual la devuelve `get_trading_history_positions`. */
export interface FilaHistorialMt5 {
  position_id?: string;
  symbol?: string;
  type?: string;
  open_time?: string;
  close_time?: string;
  open_volume?: number;
  open_price?: number;
  close_price?: number;
  stop_loss?: number;
  take_profit?: number;
  profit?: number;
  open_reason?: string;
  close_reason?: string;
  comment?: string;
}

export interface OperacionBitacora {
  positionId: string;
  simbolo: string;
  lado: 'compra' | 'venta';
  volumen: number;
  abiertaEn: string;
  cerradaEn: string;
  /** Día del bróker en que cerró, AAAA-MM-DD. Es lo que agrupa el calendario. */
  fecha: string;
  precioApertura: number;
  precioCierre: number;
  stopLoss?: number;
  takeProfit?: number;
  /** Neto si hay `costos`; si no, lo que informa MT5 sin comisiones ni swap. */
  profit: number;
  /** Comisión + swap + cargos, ya sumados en `profit`. Ausente = no se pudieron leer. */
  costos?: number;
  motivoApertura?: string;
  motivoCierre?: string;
  comentario?: string;
  /** Sólo existe si alguien la anotó. */
  anotacion?: AnotacionOperacion;
}

export interface AnotacionOperacion {
  /** Puede quedar vacía si sólo se anotaron emociones. */
  nota: string;
  /** Texto libre, como se dijo. Para contar, `emociones`. */
  emocion?: string;
  /** Emociones de la lista, con intensidad y momento: una por momento. */
  emociones?: EmocionRegistrada[];
  setup?: string;
  estrategia?: string;
  reglasVioladas: string[];
  creadaEn: string;
  editadaEn?: string;
}

export interface DiaBitacora {
  fecha: string;
  profit: number;
  operaciones: number;
  ganadoras: number;
  perdedoras: number;
  breakeven: number;
  simbolos: string[];
  /** Nota libre del día, si hay. */
  nota?: string;
  /** Qué se vio del comportamiento ese día: prisa, venganza, sobreconfianza. */
  psicologia?: string;
  /** Errores concretos a corregir, en orden. */
  errores?: string[];
  /** Si se respetó el plan del día. */
  planRespetado?: boolean;
}

/** Errores que el mismo texto aparece en más de un día: no son anécdotas. */
export interface ErrorRecurrente {
  error: string;
  /** En cuántos días del rango apareció. */
  dias: number;
  /** Los días concretos, para ir a verlos. */
  fechas: string[];
}

/** Un día en rojo con lo que se anotó: la lista de "acá salí del plan". */
export interface DiaMalo {
  fecha: string;
  profit: number;
  operaciones: number;
  nota?: string;
  psicologia?: string;
  errores?: string[];
}

export interface ResumenBitacora {
  desde: string;
  hasta: string;
  operaciones: number;
  profit: number;
  /** En cuántas no se pudieron leer comisiones: ahí `profit` es bruto. */
  operacionesSinComisiones?: number;
  ganadoras: number;
  perdedoras: number;
  /** Racha de días consecutivos con profit positivo contando desde el más reciente. */
  rachaGanadora: number;
  rachaPerdedora: number;
  mejorDia: string | null;
  peorDia: string | null;
  dias: DiaBitacora[];
  /** Del error que más se repite al menos, con en cuántos días apareció. */
  erroresRecurrentes: ErrorRecurrente[];
  /** Los días en rojo, del peor al menos. */
  diasMalos: DiaMalo[];
  /**
   * Saldo de la cuenta visto en la última sincronización. Es contra eso que el
   * calendario muestra el %: un profit de 50 no es lo mismo en una cuenta de
   * 500 que en una de 50.000, y el número sólo en USD no lo dice.
   */
  balance?: number;
  /** Moneda de la cuenta (USD, EUR…) para etiquetar los números. */
  moneda?: string;
  /**
   * Presente sólo cuando MT5 no contestó esta vez y estos números salen del
   * diario guardado en esta máquina. El panel y el asistente tienen que
   * decirlo: sirve leerlo sin MT5, pero lo guardado no se actualiza solo.
   */
  desactualizado?: boolean;
  /** Cuándo se sincronizó por última vez con MT5. */
  momentoLectura?: string;
  /** Por qué no se pudo sincronizar ahora. */
  motivoLectura?: string;
}

export interface ResumenDia extends DiaBitacora {
  operacionesDetalle: OperacionBitacora[];
  /** Saldo de la cuenta en la última sincronización, contra el que va el %. */
  balance?: number;
  /** Moneda de la cuenta (USD, EUR…). */
  moneda?: string;
  /** true = MT5 no contestó y esto salió del diario guardado en esta máquina. */
  desactualizado?: boolean;
  /** Cuándo se sincronizó por última vez con MT5. */
  momentoLectura?: string;
  /** Por qué no se pudo sincronizar ahora. */
  motivoLectura?: string;
}

/** Lo que se guarda del día entero. `nota` es opcional: se puede anotar sólo un error. */
export interface AnotacionDia {
  nota?: string;
  psicologia?: string;
  errores?: string[];
  planRespetado?: boolean;
  /** Check-ins de inicio y cierre de sesión, en orden. */
  checkins?: CheckinSesion[];
  creadaEn: string;
  editadaEn?: string;
}

/**
 * El diario guardado de una cuenta: lo que el programa fue juntando de MT5.
 *
 * Está **por cuenta** para una razón concreta: si la persona cambia de cuenta
 * (demo → otra), los profits de las dos se mezclarían en el mismo calendario y
 * nadie se daría cuenta. Cada cuenta guarda lo suyo y sólo se lee la activa.
 *
 * `cubiertoDesde` / `cubiertoHasta` marcan qué tramo del calendario ya se
 * sincronizó alguna vez. Sin eso, un día sin operaciones sería indistinguible
 * de un día que nunca se pudo leer, y el panel diría "sin operaciones" por un
 * simple hueco de datos.
 */
interface Espejo {
  cuenta: string;
  /** Cuándo se sincronizó por última vez con MT5, ISO. */
  sincronizadoEn: string;
  /** Tramo del calendario que ya se leyó alguna vez, AAAA-MM-DD. */
  cubiertoDesde: string;
  cubiertoHasta: string;
  /** Saldo de la cuenta visto la última vez que MT5 contestó: base del %. */
  balance?: number;
  /** Moneda de la cuenta. */
  moneda?: string;
  /** Operaciones cerradas por positionId: así MT5 puede corregirlas sin duplicar. */
  operaciones: Record<string, OperacionBitacora>;
}

interface ArchivoAnotaciones {
  operaciones: Record<string, AnotacionOperacion>;
  dias: Record<string, AnotacionDia>;
  /** Un diario por cuenta; la activa es `cuentaActiva`. */
  espejos?: Record<string, Espejo>;
  cuentaActiva?: string;
}

/** Lo que devuelve la lectura de psicotrading de un rango. */
export interface ResumenPsicotrading {
  desde: string;
  hasta: string;
  operaciones: number;
  /** Cuántas de esas operaciones tienen alguna emoción anotada. */
  conEmocion: number;
  patrones: PatronDetectado[];
  emociones: EstadisticaEmocion[];
  checkins: Array<CheckinSesion & { fecha: string }>;
  advertencias: string[];
  limites: string[];
  momentoLectura?: string;
  desactualizado?: boolean;
  motivoLectura?: string;
}

/** Check-ins por día: alcanza para inicio y cierre de varias sesiones. */
const MAXIMO_CHECKINS_DIA = 10;
/** Debajo de esto los patrones son anécdotas y hay que decirlo. */
const MUESTRA_MINIMA_PATRONES = 20;

/** Clave del diario cuando no se pudo identificar la cuenta del terminal. */
const CUENTA_SIN_DATO = 'sin-dato';

const MAXIMO_NOTA = 2_000;
const MAXIMO_CAMPO = 80;
/** Cuántos errores de un día se guardan. Un día con 40 errores ya no es un día. */
const MAXIMO_ERRORES_DIA = 40;
const LIMITE_OPERACIONES = 5_000;
/**
 * Cada cuánto se refresca el sello de sincronización si no cambió nada guardado.
 * Sin esto, cada pintado del calendario reescribiría el archivo entero (que ya
 * trae todas las operaciones acumuladas).
 */
const INTERVALO_REFRESCO_LECTURA = 10 * 60 * 1_000;

function validarNota(valor: unknown, campo: string): string {
  const limpio = String(valor ?? '').trim();
  if (!limpio) throw new Error(`La ${campo} no puede quedar vacía.`);
  if (limpio.length > MAXIMO_NOTA) {
    throw new Error(`La ${campo} es demasiado larga (máximo ${MAXIMO_NOTA} caracteres).`);
  }
  if (/\b(password|contrasena|contraseña|api[_ -]?key|secret|token|clave privada)\b/i.test(limpio)) {
    throw new Error(`No se guardan contraseñas, tokens ni secretos en la ${campo}.`);
  }
  return limpio;
}

function campoCorto(valor: unknown): string | undefined {
  const limpio = String(valor ?? '').trim();
  if (!limpio) return undefined;
  return limpio.slice(0, MAXIMO_CAMPO);
}

function numero(valor: unknown): number | undefined {
  const n = Number(valor);
  return Number.isFinite(n) ? n : undefined;
}

/** `2026-09-25T16:40:40` → `2026-09-25`. Fecha del bróker, no la local. */
function diaDe(iso: string | undefined): string {
  const texto = String(iso ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(texto) ? texto.slice(0, 10) : '';
}

export function normalizarHistorial(bruto: unknown): OperacionBitacora[] {
  const filas = Array.isArray(bruto)
    ? (bruto as FilaHistorialMt5[])
    : Array.isArray((bruto as { positions?: unknown })?.positions)
      ? ((bruto as { positions: FilaHistorialMt5[] }).positions)
      : [];

  return filas
    .map((f): OperacionBitacora | null => {
      const cerradaEn = String(f.close_time ?? '').trim();
      const fecha = diaDe(cerradaEn);
      // Sin cierre no hay día ni profit: no es una operación cerrada y la
      // bitácora no tiene de qué contarla. La descartamos en vez de inventarle
      // un resultado.
      if (!fecha) return null;
      const positionId = String(f.position_id ?? '').trim();
      if (!positionId) return null;
      const lado = String(f.type ?? '').toLowerCase() === 'sell' ? 'venta' : 'compra';
      const op: OperacionBitacora = {
        positionId,
        simbolo: String(f.symbol ?? '').trim(),
        lado,
        volumen: numero(f.open_volume) ?? 0,
        abiertaEn: String(f.open_time ?? ''),
        cerradaEn,
        fecha,
        precioApertura: numero(f.open_price) ?? 0,
        precioCierre: numero(f.close_price) ?? 0,
        profit: numero(f.profit) ?? 0,
      };
      const sl = numero(f.stop_loss);
      const tp = numero(f.take_profit);
      if (sl !== undefined) op.stopLoss = sl;
      if (tp !== undefined) op.takeProfit = tp;
      const motivoApertura = campoCorto(f.open_reason);
      const motivoCierre = campoCorto(f.close_reason);
      const comentario = campoCorto(f.comment);
      if (motivoApertura) op.motivoApertura = motivoApertura;
      if (motivoCierre) op.motivoCierre = motivoCierre;
      if (comentario) op.comentario = comentario;
      return op;
    })
    .filter((op): op is OperacionBitacora => op !== null)
    .sort((a, b) => a.cerradaEn.localeCompare(b.cerradaEn))
    .slice(-LIMITE_OPERACIONES);
}

function agruparPorDia(operaciones: OperacionBitacora[], desde: string, hasta: string): DiaBitacora[] {
  const porDia = new Map<string, OperacionBitacora[]>();
  for (const op of operaciones) {
    if (op.fecha < desde || op.fecha > hasta) continue;
    const lista = porDia.get(op.fecha);
    if (lista) lista.push(op);
    else porDia.set(op.fecha, [op]);
  }

  return [...porDia.entries()]
    .map(([fecha, ops]) => {
      const profit = ops.reduce((n, o) => n + o.profit, 0);
      return {
        fecha,
        profit: Math.round(profit * 100) / 100,
        operaciones: ops.length,
        ganadoras: ops.filter((o) => o.profit > 0).length,
        perdedoras: ops.filter((o) => o.profit < 0).length,
        breakeven: ops.filter((o) => o.profit === 0).length,
        simbolos: [...new Set(ops.map((o) => o.simbolo).filter(Boolean))].sort(),
      } satisfies DiaBitacora;
    })
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Sobre el día armado con los números de MT5, pega lo que se anotó del día. */
function fusionarAnotacion(dia: DiaBitacora, anotacion: AnotacionDia | undefined): DiaBitacora {
  if (!anotacion) return dia;
  return {
    ...dia,
    ...(anotacion.nota ? { nota: anotacion.nota } : {}),
    ...(anotacion.psicologia ? { psicologia: anotacion.psicologia } : {}),
    ...(anotacion.errores?.length ? { errores: anotacion.errores } : {}),
    ...(anotacion.planRespetado !== undefined ? { planRespetado: anotacion.planRespetado } : {}),
  };
}

/** El mismo error escrito distinto es el mismo error: sin esto no se puede contar. */
function claveError(error: string): string {
  return error.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Errores que aparecen en más de un día.
 *
 * El valor está en el conteo: si "entré sin confirmación" está en cuatro días
 * no es una anécdotа de un mal rato, es el patrón que hay que cortar.
 */
export function erroresRecurrentes(dias: DiaBitacora[]): ErrorRecurrente[] {
  const porError = new Map<string, ErrorRecurrente>();
  for (const dia of dias) {
    // En un mismo día puede estar escrito dos veces y contar una sola vez.
    const yaVistos = new Set<string>();
    for (const bruto of dia.errores ?? []) {
      const clave = claveError(bruto);
      if (!clave || yaVistos.has(clave)) continue;
      yaVistos.add(clave);
      const previo = porError.get(clave);
      if (previo) {
        previo.dias++;
        previo.fechas.push(dia.fecha);
      } else {
        porError.set(clave, { error: bruto.trim(), dias: 1, fechas: [dia.fecha] });
      }
    }
  }
  return [...porError.values()].sort((a, b) => b.dias - a.dias || a.error.localeCompare(b.error));
}

/** Los días en rojo, del peor al menos, con lo que se anotó de cada uno. */
export function diasMalos(dias: DiaBitacora[]): DiaMalo[] {
  return dias
    .filter((dia) => dia.profit < 0)
    .map((dia) => ({
      fecha: dia.fecha,
      profit: dia.profit,
      operaciones: dia.operaciones,
      ...(dia.nota ? { nota: dia.nota } : {}),
      ...(dia.psicologia ? { psicologia: dia.psicologia } : {}),
      ...(dia.errores?.length ? { errores: dia.errores } : {}),
    }))
    .sort((a, b) => a.profit - b.profit);
}

function rachas(dias: DiaBitacora[]): { ganadora: number; perdedora: number } {
  let ganadora = 0;
  let perdedora = 0;
  for (let i = dias.length - 1; i >= 0; i--) {
    const dia = dias[i];
    if (!dia) continue;
    const profit = dia.profit;
    if (profit > 0) {
      if (perdedora > 0) break;
      ganadora++;
    } else if (profit < 0) {
      if (ganadora > 0) break;
      perdedora++;
    } else {
      break;
    }
  }
  return { ganadora, perdedora };
}

/**
 * Saca de la respuesta de `get_trading_account_info` las tres cosas que le
 * importan a la bitácora: qué cuenta es (para no mezclar diarios), cuánto vale
 * (contra eso se calcula el % del calendario) y en qué moneda.
 *
 * El shape del MCP no está escrito en ningún lado y puede cambiar, así que se
 * buscan los nombres habituales arriba de todo y en los envoltorios típicos.
 * Si algo no se entiende se devuelve sólo lo que se entendió: nunca se inventa
 * un valor para completar el cuadro.
 */
function extraerCuenta(bruto: unknown): { id?: string; balance?: number; moneda?: string } {
  const raiz = (bruto ?? {}) as Record<string, unknown>;
  const envoltorios = [raiz, raiz['account'], raiz['cuenta'], raiz['result'], raiz['data']]
    .filter((envoltorio): envoltorio is Record<string, unknown> =>
      !!envoltorio && typeof envoltorio === 'object',
    );
  let id: string | undefined;
  let balance: number | undefined;
  let moneda: string | undefined;

  const clavesId = ['login', 'cuenta', 'account', 'account_login', 'login_number', 'numero_cuenta'];
  const clavesBalance = ['balance', 'saldo', 'account_balance'];
  const clavesMoneda = ['currency', 'moneda', 'account_currency', 'moneda_cuenta'];

  for (const envoltorio of envoltorios) {
    for (const clave of clavesId) {
      if (id) break;
      const valor = envoltorio[clave];
      if (typeof valor === 'number' && Number.isFinite(valor)) id = String(valor);
      else if (typeof valor === 'string' && valor.trim()) id = valor.trim();
    }
    for (const clave of clavesBalance) {
      if (balance !== undefined) break;
      const valor = envoltorio[clave];
      if (typeof valor === 'number' && Number.isFinite(valor)) balance = valor;
      else if (typeof valor === 'string' && Number.isFinite(Number(valor.trim())) && valor.trim()) {
        balance = Number(valor.trim());
      }
    }
    for (const clave of clavesMoneda) {
      if (moneda) break;
      const valor = envoltorio[clave];
      if (typeof valor === 'string' && valor.trim()) moneda = valor.trim().toUpperCase().slice(0, 5);
    }
  }
  return {
    ...(id ? { id } : {}),
    ...(balance !== undefined ? { balance } : {}),
    ...(moneda ? { moneda } : {}),
  };
}

/** Qué fecha se cubrió antes: para no perder tramo al sincronizar rangos distintos. */
function antesDe(previa: string | undefined, fecha: string): string {
  return !previa || fecha < previa ? fecha : previa;
}

/** Qué fecha se cubrió después. */
function despuesDe(previa: string | undefined, fecha: string): string {
  return !previa || fecha > previa ? fecha : previa;
}

/** Si un día cae dentro de lo que ya se sincronizó alguna vez con MT5. */
function dentroDelTramo(desde: string, hasta: string, fecha: string): boolean {
  return fecha >= desde && fecha <= hasta;
}

/**
 * El diario no crece sin límite: el terminal llega a devolver 5000 operaciones
 * y acumularlas para siempre deja un archivo que nadie puede abrir. Se quedan
 * las más recientes por fecha de cierre.
 */
function recortarEspejo(
  operaciones: Record<string, OperacionBitacora>,
): Record<string, OperacionBitacora> {
  const lista = Object.values(operaciones).sort((a, b) => a.cerradaEn.localeCompare(b.cerradaEn));
  const quedan = lista.length > LIMITE_OPERACIONES ? lista.slice(-LIMITE_OPERACIONES) : lista;
  return Object.fromEntries(quedan.map((op) => [op.positionId, op]));
}

export class BitacoraTrader {
  private readonly archivo: string;

  /**
   * @param directorio carpeta donde vive el archivo de la bitácora.
   * @param usuario   dueño de la bitácora (define el nombre del archivo).
   * @param historial trae las operaciones cerradas de MT5 para el rango.
   * @param cuenta    trae la cuenta del terminal, para no mezclar en un mismo
   *                  calendario los profits de dos cuentas distintas. Si no se
   *                  pasa o falla, se sigue con la última cuenta conocida.
   */
  constructor(
    directorio: string,
    usuario: string,
    private readonly historial: (desde: string, hasta: string) => Promise<unknown>,
    private readonly cuenta?: () => Promise<unknown>,
    /** Comisión + swap por posición entre dos momentos. El historial no los trae. */
    private readonly costos?: (desde: string, hasta: string) => Promise<Record<string, number>>,
  ) {
    this.archivo = join(directorio, `${nombreSeguro(usuario)}.json`);
  }

  private async leerAnotaciones(): Promise<ArchivoAnotaciones> {
    try {
      const datos = JSON.parse(await readFile(this.archivo, 'utf8')) as Partial<ArchivoAnotaciones>;
      return {
        operaciones: datos.operaciones ?? {},
        dias: datos.dias ?? {},
        ...(datos.espejos ? { espejos: datos.espejos } : {}),
        ...(datos.cuentaActiva ? { cuentaActiva: datos.cuentaActiva } : {}),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { operaciones: {}, dias: {} };
      // Un archivo corrupto no tira abajo la bitácora: se empieza de cero y el
      // próximo sincronizado vuelve a cargar el historial desde MT5.
      if (error instanceof SyntaxError) return { operaciones: {}, dias: {} };
      throw error;
    }
  }

  private async escribirAnotaciones(datos: ArchivoAnotaciones): Promise<void> {
    await mkdir(dirname(this.archivo), { recursive: true });
    const temporal = `${this.archivo}.${process.pid}.tmp`;
    await writeFile(temporal, JSON.stringify(datos, null, 2), 'utf8');
    await rename(temporal, this.archivo);
  }

  private async traer(desde: string, hasta: string): Promise<OperacionBitacora[]> {
    const ops = normalizarHistorial(await this.historial(`${desde}T00:00:00`, `${hasta}T23:59:59`));
    if (!this.costos || ops.length === 0) return ops;
    let costos: Record<string, number>;
    try {
      // La comisión puede cobrarse al abrir: el rango arranca en la apertura.
      const primera = ops.reduce((min, o) => (o.abiertaEn && o.abiertaEn < min ? o.abiertaEn : min), `${desde}T00:00:00`);
      costos = await this.costos(primera, `${hasta}T23:59:59`);
    } catch {
      // Sin costos la bitácora sirve igual, y `operacionesSinComisiones` lo dice.
      return ops;
    }
    return ops.map((op) => {
      const costo = costos[op.positionId];
      return costo === undefined
        ? op
        : { ...op, costos: costo, profit: Math.round((op.profit + costo) * 100) / 100 };
    });
  }

  /**
   * Trae lo último de MT5 y lo va guardando en el diario.
   *
   * Es la única puerta de lectura: el resumen y el detalle pasan por acá, así
   * el archivo se actualiza cada vez que el terminal contesta, y cuando no
   * contesta se sirve lo ya guardado con el motivo a la vista. Si nunca se
   * sincronizó, el error se propaga tal cual — "MT5 no responde" y nunca "sin
   * operaciones".
   */
  private async sincronizar(
    desde: string,
    hasta: string,
  ): Promise<{
    operaciones: OperacionBitacora[];
    espejo: Espejo;
    datos: ArchivoAnotaciones;
    fallo?: string;
  }> {
    const datos = await this.leerAnotaciones();

    let leidas: OperacionBitacora[];
    try {
      leidas = await this.traer(desde, hasta);
    } catch (error) {
      const guardado = datos.cuentaActiva ? datos.espejos?.[datos.cuentaActiva] : undefined;
      if (!guardado) throw error;
      return {
        operaciones: Object.values(guardado.operaciones),
        espejo: guardado,
        datos,
        fallo: mensajeDeError(error),
      };
    }

    const cuenta = await this.leerCuenta(datos);
    const previo = datos.espejos?.[cuenta.id];
    const juntadas: Record<string, OperacionBitacora> = { ...(previo?.operaciones ?? {}) };
    // MT5 es la verdad de los números: lo que trae ahora pisa lo que había.
    // Lo que no trae no se borra: si el terminal recortó el historial, ese día
    // pasó igual y sacarlo del diario sería mentir.
    for (const op of leidas) {
      // Una lectura sin comisiones no pisa el neto que ya se sabía.
      const sabida = juntadas[op.positionId];
      if (op.costos === undefined && sabida?.costos !== undefined) continue;
      juntadas[op.positionId] = op;
    }

    const espejo: Espejo = {
      cuenta: cuenta.id,
      sincronizadoEn: new Date().toISOString(),
      cubiertoDesde: antesDe(previo?.cubiertoDesde, desde),
      cubiertoHasta: despuesDe(previo?.cubiertoHasta, hasta),
      ...(cuenta.balance !== undefined ? { balance: cuenta.balance } : {}),
      ...(cuenta.moneda ? { moneda: cuenta.moneda } : {}),
      operaciones: recortarEspejo(juntadas),
    };

    // Si no cambió nada y el sello es reciente, no se reescribe el archivo
    // entero en cada pintado del calendario: se conserva el sello anterior.
    const sinCambios =
      !!previo &&
      previo.cubiertoDesde === espejo.cubiertoDesde &&
      previo.cubiertoHasta === espejo.cubiertoHasta &&
      previo.balance === espejo.balance &&
      previo.moneda === espejo.moneda &&
      JSON.stringify(previo.operaciones) === JSON.stringify(espejo.operaciones) &&
      Date.now() - Date.parse(previo.sincronizadoEn) < INTERVALO_REFRESCO_LECTURA;
    if (sinCambios && previo) {
      return { operaciones: Object.values(previo.operaciones), espejo: previo, datos };
    }

    try {
      await this.escribirAnotaciones({
        ...datos,
        cuentaActiva: cuenta.id,
        espejos: { ...(datos.espejos ?? {}), [cuenta.id]: espejo },
      });
    } catch {
      // Si no se pudo guardar, la lectura salió igual: no vale romper el
      // resumen que se está mostrando ahora; el próximo intento reintenta.
    }
    return { operaciones: Object.values(espejo.operaciones), espejo, datos };
  }

  /**
   * Qué cuenta es y cuánto vale.
   *
   * La identidad sirve para no mezclar en un mismo calendario los profits de
   * dos cuentas (demo y real, por ejemplo) — nadie se daría cuenta hasta que
   * los números no cerraran. El saldo es contra el que después se calcula el %
   * de cada día: un profit de 50 no es lo mismo en una cuenta de 500.
   *
   * Si el terminal no contesta o la respuesta no se entiende, se sigue con lo
   * último guardado: lo que no se hace es inventar un valor.
   */
  private async leerCuenta(
    datos: ArchivoAnotaciones,
  ): Promise<{ id: string; balance?: number; moneda?: string }> {
    const guardada = datos.cuentaActiva ? datos.espejos?.[datos.cuentaActiva] : undefined;
    const conLegado = (leida: { id?: string; balance?: number; moneda?: string }) => ({
      id: leida.id ?? datos.cuentaActiva ?? CUENTA_SIN_DATO,
      ...(leida.balance !== undefined
        ? { balance: leida.balance }
        : guardada?.balance !== undefined
          ? { balance: guardada.balance }
          : {}),
      ...(leida.moneda
        ? { moneda: leida.moneda }
        : guardada?.moneda
          ? { moneda: guardada.moneda }
          : {}),
    });

    if (!this.cuenta) return conLegado({});
    try {
      return conLegado(extraerCuenta(await this.cuenta()));
    } catch {
      return conLegado({});
    }
  }

  /** Resumen agregado por día para el calendario. */
  async resumen(desde: string, hasta: string): Promise<ResumenBitacora> {
    const { operaciones, espejo, datos, fallo } = await this.sincronizar(desde, hasta);

    const dias = agruparPorDia(operaciones, desde, hasta).map((d) =>
      fusionarAnotacion(d, datos.dias[d.fecha]),
    );
    const delRango = operaciones.filter((o) => o.fecha >= desde && o.fecha <= hasta);

    const profit = Math.round(dias.reduce((n, d) => n + d.profit, 0) * 100) / 100;
    const racha = rachas(dias);
    const sinComisiones = delRango.filter((o) => o.costos === undefined).length;
    const conGanancia = dias.filter((d) => d.profit > 0);
    const conPerdida = dias.filter((d) => d.profit < 0);

    return {
      desde,
      hasta,
      operaciones: delRango.length,
      profit,
      ...(sinComisiones > 0 ? { operacionesSinComisiones: sinComisiones } : {}),
      ganadoras: dias.reduce((n, d) => n + d.ganadoras, 0),
      perdedoras: dias.reduce((n, d) => n + d.perdedoras, 0),
      rachaGanadora: racha.ganadora,
      rachaPerdedora: racha.perdedora,
      mejorDia: conGanancia.length ? conGanancia.reduce((a, b) => (b.profit > a.profit ? b : a)).fecha : null,
      peorDia: conPerdida.length ? conPerdida.reduce((a, b) => (b.profit < a.profit ? b : a)).fecha : null,
      dias,
      erroresRecurrentes: erroresRecurrentes(dias),
      diasMalos: diasMalos(dias),
      ...(espejo.balance !== undefined ? { balance: espejo.balance } : {}),
      ...(espejo.moneda ? { moneda: espejo.moneda } : {}),
      // El sello va siempre: es lo que permite saber de cuándo es lo que se
      // está mirando, venga del terminal o del diario guardado.
      momentoLectura: espejo.sincronizadoEn,
      ...(fallo ? { desactualizado: true, motivoLectura: fallo } : {}),
    };
  }

  /** Un día concreto con sus operaciones y sus anotaciones ya fusionadas. */
  async detalleDia(fecha: string): Promise<ResumenDia> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha inválida: usá AAAA-MM-DD.');
    const { operaciones, espejo, datos, fallo } = await this.sincronizar(fecha, fecha);

    // Con MT5 caído sólo se puede responder por un día que ya se sincronizó
    // alguna vez. Fuera de ese tramo, "sin operaciones" sería inventado.
    if (fallo && !dentroDelTramo(espejo.cubiertoDesde, espejo.cubiertoHasta, fecha)) {
      throw new Error(
        `MT5 no responde (${fallo}) y ${fecha} todavía no estaba en el diario. ` +
          'Abrí MetaTrader 5 y volvé a abrir la bitácora: se actualiza sola.',
      );
    }

    const delDia = operaciones.filter((o) => o.fecha === fecha);
    const detalle: OperacionBitacora[] = delDia.map((o) => {
      const anotacion = datos.operaciones[o.positionId];
      return anotacion ? { ...o, anotacion } : o;
    });
    const profit = Math.round(delDia.reduce((n, o) => n + o.profit, 0) * 100) / 100;

    return {
      ...fusionarAnotacion(
        {
          fecha,
          profit,
          operaciones: delDia.length,
          ganadoras: delDia.filter((o) => o.profit > 0).length,
          perdedoras: delDia.filter((o) => o.profit < 0).length,
          breakeven: delDia.filter((o) => o.profit === 0).length,
          simbolos: [...new Set(delDia.map((o) => o.simbolo).filter(Boolean))].sort(),
        },
        datos.dias[fecha],
      ),
      operacionesDetalle: detalle,
      ...(espejo.balance !== undefined ? { balance: espejo.balance } : {}),
      ...(espejo.moneda ? { moneda: espejo.moneda } : {}),
      momentoLectura: espejo.sincronizadoEn,
      ...(fallo ? { desactualizado: true, motivoLectura: fallo } : {}),
    };
  }

  /** Anota el porqué de una operación concreta. */
  async anotarOperacion(
    positionId: string,
    campos: {
      nota?: string;
      emocion?: string;
      emociones?: EmocionRegistrada[];
      setup?: string;
      estrategia?: string;
      reglasVioladas?: string[];
    },
  ): Promise<AnotacionOperacion> {
    const id = String(positionId ?? '').trim();
    if (!id) throw new Error('Falta el id de la operación (positionId).');
    const ahora = new Date().toISOString();
    const previa = (await this.leerAnotaciones()).operaciones[id];
    const reglas = (campos.reglasVioladas ?? [])
      .map((r) => campoCorto(r) ?? '')
      .filter(Boolean)
      .slice(0, 20);
    const emociones = campos.emociones?.length
      ? juntarEmociones(previa?.emociones, campos.emociones)
      : previa?.emociones;

    // Anotar sólo cómo te sentías es válido: la nota anterior se conserva. Sin
    // nota nueva, sin nota anterior y sin emociones no hay nada que guardar.
    const nota = String(campos.nota ?? '').trim()
      ? validarNota(campos.nota, 'nota')
      : campos.emociones?.length
        ? (previa?.nota ?? '')
        : validarNota(campos.nota, 'nota');
    // Lo que no vino en esta llamada no se borra: una emoción anotada después
    // no puede llevarse puestos el setup y las reglas de antes.
    const emocion = campoCorto(campos.emocion) ?? previa?.emocion;
    const setup = campoCorto(campos.setup) ?? previa?.setup;
    const estrategia = campoCorto(campos.estrategia) ?? previa?.estrategia;

    const anotacion: AnotacionOperacion = {
      nota,
      reglasVioladas: campos.reglasVioladas ? reglas : (previa?.reglasVioladas ?? []),
      creadaEn: previa?.creadaEn ?? ahora,
      editadaEn: previa ? ahora : undefined,
      ...(emocion ? { emocion } : {}),
      ...(emociones?.length ? { emociones } : {}),
      ...(setup ? { setup } : {}),
      ...(estrategia ? { estrategia } : {}),
    };

    const datos = await this.leerAnotaciones();
    datos.operaciones[id] = anotacion;
    await this.escribirAnotaciones(datos);
    return anotacion;
  }

  /**
   * Anota el día entero: la nota, la psicología, los errores y el plan.
   *
   * Los **errores se acumulan** y no se pisan: el asistente anota uno desde la
   * conversación y la persona agrega otros desde el panel, y lo primero no se
   * pierde (ambos escriben por la misma puerta, enfoque C). La psicología y el
   * plan sí se reemplazan, porque son una lectura del día y no una lista.
   */
  async anotarDia(
    fecha: string,
    campos: { nota?: string; psicologia?: string; errores?: string[]; planRespetado?: boolean },
  ): Promise<AnotacionDia & { fecha: string }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha inválida: usá AAAA-MM-DD.');
    const datos = await this.leerAnotaciones();
    const previa = datos.dias[fecha];
    const ahora = new Date().toISOString();

    const nota = campos.nota?.trim() ? validarNota(campos.nota, 'nota') : undefined;
    const psicologia = campos.psicologia?.trim()
      ? validarNota(campos.psicologia, 'psicología')
      : undefined;
    const erroresNuevos = (campos.errores ?? [])
      .map((e) => campoCorto(e) ?? '')
      .filter(Boolean);
    const planRespetado = typeof campos.planRespetado === 'boolean' ? campos.planRespetado : undefined;

    if (!nota && !psicologia && !erroresNuevos.length && planRespetado === undefined) {
      throw new Error('No hay nada que anotar: mandá una nota, la psicología, errores o si se respetó el plan.');
    }

    // Acumula sin repetir: el mismo error escrito distinto entra una sola vez.
    const errores = [...(previa?.errores ?? [])];
    for (const error of erroresNuevos) {
      if (!errores.some((e) => claveError(e) === claveError(error))) errores.push(error);
    }

    const notaFinal = nota ?? previa?.nota;
    const psicologiaFinal = psicologia ?? previa?.psicologia;
    const planFinal = planRespetado ?? previa?.planRespetado;

    const entrada: AnotacionDia = {
      creadaEn: previa?.creadaEn ?? ahora,
      ...(previa ? { editadaEn: ahora } : {}),
      ...(notaFinal ? { nota: notaFinal } : {}),
      ...(psicologiaFinal ? { psicologia: psicologiaFinal } : {}),
      ...(errores.length ? { errores: errores.slice(-MAXIMO_ERRORES_DIA) } : {}),
      ...(planFinal !== undefined ? { planRespetado: planFinal } : {}),
      ...(previa?.checkins?.length ? { checkins: previa.checkins } : {}),
    };
    datos.dias[fecha] = entrada;
    await this.escribirAnotaciones(datos);
    return { fecha, ...entrada };
  }

  /**
   * Check-in de sesión: cómo llega la persona a operar (inicio) o cómo se va
   * (cierre). No necesita MT5: es lo que la persona dice de sí misma.
   */
  async registrarCheckin(
    fecha: string,
    campos: { momento?: unknown; emocion?: unknown; intensidad?: unknown; energia?: unknown; nota?: unknown },
  ): Promise<CheckinSesion & { fecha: string }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha inválida: usá AAAA-MM-DD.');
    const ahora = new Date().toISOString();
    const checkin = validarCheckin(campos, ahora);
    if (checkin.nota) checkin.nota = validarNota(checkin.nota, 'nota del check-in');
    const datos = await this.leerAnotaciones();
    const previa = datos.dias[fecha];
    datos.dias[fecha] = {
      ...(previa ?? { creadaEn: ahora }),
      ...(previa ? { editadaEn: ahora } : {}),
      checkins: [...(previa?.checkins ?? []), checkin].slice(-MAXIMO_CHECKINS_DIA),
    };
    await this.escribirAnotaciones(datos);
    return { fecha, ...checkin };
  }

  /**
   * La lectura de psicotrading de un rango: patrones que muestra el historial,
   * resultados por emoción anotada y los check-ins de sesión.
   *
   * Los números salen de la misma sincronización que el calendario: si MT5 no
   * contesta se usa el diario guardado y se dice; si nunca se sincronizó, el
   * error se propaga — nunca "sin patrones" por un terminal caído.
   */
  async psicologia(desde: string, hasta: string, opciones: OpcionesPatrones = {}): Promise<ResumenPsicotrading> {
    const { operaciones, espejo, datos, fallo } = await this.sincronizar(desde, hasta);
    const delRango = operaciones
      .filter((o) => o.fecha >= desde && o.fecha <= hasta)
      .map((o) => {
        const anotacion = datos.operaciones[o.positionId];
        return anotacion ? { ...o, anotacion } : o;
      });
    const emociones = estadisticaPorEmocion(delRango);
    const conEmocion = delRango.filter(
      (o) => o.anotacion?.emociones?.length || o.anotacion?.emocion,
    ).length;
    const checkins = Object.entries(datos.dias)
      .filter(([fecha]) => fecha >= desde && fecha <= hasta)
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([fecha, dia]) => (dia.checkins ?? []).map((c) => ({ fecha, ...c })));

    const advertencias: string[] = [];
    if (delRango.length < MUESTRA_MINIMA_PATRONES) {
      advertencias.push(
        `Son ${delRango.length} operaciones: con menos de ${MUESTRA_MINIMA_PATRONES} un patrón puede ser casualidad.`,
      );
    }
    if (delRango.length && !conEmocion) {
      advertencias.push('Ninguna operación del rango tiene emoción anotada: la tabla por emoción queda vacía.');
    }

    return {
      desde,
      hasta,
      operaciones: delRango.length,
      conEmocion,
      patrones: detectarPatrones(delRango, opciones),
      emociones,
      checkins,
      advertencias,
      limites: LIMITES_PSICOTRADING,
      momentoLectura: espejo.sincronizadoEn,
      ...(fallo ? { desactualizado: true, motivoLectura: fallo } : {}),
    };
  }

  /** Anotaciones guardadas, para diagnóstico y pruebas. */
  async leerTodo(): Promise<ArchivoAnotaciones> {
    return this.leerAnotaciones();
  }
}
