/**
 * Psicotrading: las emociones al lado de los números.
 *
 * Tres piezas, todas puras (sin disco ni MT5) para poder probarlas solas:
 *
 * - **Emociones con forma**: una lista cerrada, intensidad 1–5 y el momento
 *   (antes, durante, después). El texto libre de `emocion` sigue existiendo,
 *   pero "re caliente" y "con bronca" no se pueden contar; "frustracion 4
 *   antes" sí.
 * - **Check-in de sesión**: cómo llega la persona a operar y cómo se va.
 * - **Patrones**: lo que el historial de MT5 sí muestra sin que nadie lo
 *   anote — subir el lote después de perder, volver a entrar a los pocos
 *   minutos de una pérdida, saltar a otro símbolo, rachas, operar fuera de
 *   horario, cortar ganadoras antes del objetivo.
 *
 * Lo que el historial **no** muestra se dice, no se inventa: MT5 sólo
 * devuelve el stop final de cada operación, así que "movió el stop" no se
 * puede detectar desde acá. Para eso hace falta registrar el stop original al
 * abrir (la bitácora automática, del lado de la PC).
 */
import type { OperacionBitacora } from './bitacora.js';

export const EMOCIONES = [
  'calma',
  'confianza',
  'euforia',
  'miedo',
  'ansiedad',
  'frustracion',
  'impaciencia',
  'venganza',
  'aburrimiento',
  'duda',
] as const;
export type Emocion = (typeof EMOCIONES)[number];

export const MOMENTOS_EMOCION = ['antes', 'durante', 'despues'] as const;
export type MomentoEmocion = (typeof MOMENTOS_EMOCION)[number];

export const MOMENTOS_CHECKIN = ['inicio', 'cierre'] as const;
export type MomentoCheckin = (typeof MOMENTOS_CHECKIN)[number];

export interface EmocionRegistrada {
  emocion: Emocion;
  /** 1 = apenas, 5 = dominó la decisión. */
  intensidad?: number;
  momento: MomentoEmocion;
}

export interface CheckinSesion {
  momento: MomentoCheckin;
  emocion: Emocion;
  intensidad: number;
  /** 1–5: cansancio/energía. Operar agotado es un dato, no una excusa. */
  energia?: number;
  nota?: string;
  creadoEn: string;
}

/** Sinónimos frecuentes → la emoción de la lista. Sin acentos y en minúscula. */
const SINONIMOS: Record<string, Emocion> = {
  calmado: 'calma',
  tranquilo: 'calma',
  tranquilidad: 'calma',
  seguro: 'confianza',
  confiado: 'confianza',
  eufórico: 'euforia',
  euforico: 'euforia',
  sobreconfianza: 'euforia',
  temor: 'miedo',
  nervios: 'ansiedad',
  nervioso: 'ansiedad',
  ansioso: 'ansiedad',
  frustrado: 'frustracion',
  bronca: 'frustracion',
  enojo: 'frustracion',
  enojado: 'frustracion',
  impaciente: 'impaciencia',
  apuro: 'impaciencia',
  prisa: 'impaciencia',
  revancha: 'venganza',
  aburrido: 'aburrimiento',
  dudas: 'duda',
  indeciso: 'duda',
};

function plano(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/** La emoción de la lista que corresponde al texto, o `undefined` si no se reconoce. */
export function emocionDe(texto: unknown): Emocion | undefined {
  const limpio = plano(String(texto ?? ''));
  if (!limpio) return undefined;
  if ((EMOCIONES as readonly string[]).includes(limpio)) return limpio as Emocion;
  return SINONIMOS[limpio];
}

function escala(valor: unknown, campo: string): number | undefined {
  if (valor === undefined || valor === null || valor === '') return undefined;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > 5) {
    throw new Error(`${campo} va de 1 a 5 (entero).`);
  }
  return n;
}

/** Valida una emoción con forma. El mensaje de error dice qué valores existen. */
export function validarEmocion(
  emocion: unknown,
  intensidad?: unknown,
  momento?: unknown,
): EmocionRegistrada {
  const reconocida = emocionDe(emocion);
  if (!reconocida) {
    throw new Error(`Emoción no reconocida: "${String(emocion ?? '')}". Usá una de: ${EMOCIONES.join(', ')}.`);
  }
  const cuando = plano(String(momento ?? 'durante')) || 'durante';
  if (!(MOMENTOS_EMOCION as readonly string[]).includes(cuando)) {
    throw new Error(`El momento de la emoción es ${MOMENTOS_EMOCION.join(', ')}.`);
  }
  const nivel = escala(intensidad, 'La intensidad');
  return {
    emocion: reconocida,
    momento: cuando as MomentoEmocion,
    ...(nivel !== undefined ? { intensidad: nivel } : {}),
  };
}

/** Junta emociones: una por momento; la nueva del mismo momento reemplaza a la vieja. */
export function juntarEmociones(
  previas: EmocionRegistrada[] | undefined,
  nuevas: EmocionRegistrada[],
): EmocionRegistrada[] {
  const porMomento = new Map<MomentoEmocion, EmocionRegistrada>();
  for (const e of previas ?? []) porMomento.set(e.momento, e);
  for (const e of nuevas) porMomento.set(e.momento, e);
  return MOMENTOS_EMOCION.flatMap((m) => (porMomento.has(m) ? [porMomento.get(m)!] : []));
}

export function validarCheckin(
  campos: { momento?: unknown; emocion?: unknown; intensidad?: unknown; energia?: unknown; nota?: unknown },
  ahora: string,
): CheckinSesion {
  const momento = plano(String(campos.momento ?? ''));
  if (!(MOMENTOS_CHECKIN as readonly string[]).includes(momento)) {
    throw new Error('El check-in es de inicio (antes de operar) o de cierre (al terminar).');
  }
  const { emocion } = validarEmocion(campos.emocion);
  const intensidad = escala(campos.intensidad, 'La intensidad');
  if (intensidad === undefined) throw new Error('Falta la intensidad (1 a 5).');
  const energia = escala(campos.energia, 'La energía');
  const nota = String(campos.nota ?? '').trim().slice(0, 500);
  return {
    momento: momento as MomentoCheckin,
    emocion,
    intensidad,
    ...(energia !== undefined ? { energia } : {}),
    ...(nota ? { nota } : {}),
    creadoEn: ahora,
  };
}

// --- Patrones ----------------------------------------------------------------

export type TipoPatron =
  | 'lote_tras_perdida'
  | 'revancha'
  | 'cambio_simbolo_tras_perdida'
  | 'racha_perdedora'
  | 'fuera_de_horario'
  | 'ganadoras_cortadas';

export interface PatronDetectado {
  tipo: TipoPatron;
  titulo: string;
  /** Cuántas veces apareció en el rango. */
  veces: number;
  /** Las operaciones que lo muestran (hasta 10, las más recientes). */
  operaciones: string[];
  /** Suma del profit de esas operaciones. */
  profit: number;
  detalle: string;
}

export interface OpcionesPatrones {
  /** Minutos tras una pérdida dentro de los que una entrada nueva cuenta como revancha. */
  minutosRevancha?: number;
  /** Minutos tras una pérdida dentro de los que saltar de símbolo cuenta. */
  minutosCambioSimbolo?: number;
  /** Desde cuántas pérdidas seguidas es racha. */
  rachaMinima?: number;
  /** Horario de operación del plan, hora del bróker, HH:MM. Sin él no se evalúa. */
  horario?: { desde: string; hasta: string };
}

/**
 * Las fechas de MT5 vienen en hora del bróker, sin zona. Se leen todas como
 * UTC: lo único que se usa son diferencias y la hora del día, y las dos
 * quedan bien mientras todas vengan del mismo bróker.
 */
function instante(fecha: string): number {
  const texto = fecha.trim().replace(' ', 'T');
  return Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(texto) ? texto : `${texto}Z`);
}

function minutosDelDia(fecha: string): number | undefined {
  const m = /T?(\d{2}):(\d{2})/.exec(fecha.trim().slice(10));
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

function hhmm(texto: string, campo: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(texto.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`${campo}: usá HH:MM (hora del bróker).`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

/** La última operación cerrada antes de que se abriera `op`. */
function anteriorCerrada(ordenadas: OperacionBitacora[], op: OperacionBitacora): OperacionBitacora | undefined {
  const apertura = instante(op.abiertaEn);
  let mejor: OperacionBitacora | undefined;
  for (const otra of ordenadas) {
    if (otra.positionId === op.positionId) continue;
    const cierre = instante(otra.cerradaEn);
    if (!(cierre <= apertura)) continue;
    if (!mejor || cierre > instante(mejor.cerradaEn)) mejor = otra;
  }
  return mejor;
}

/** Ganadora que cerró sin llegar al take profit que ella misma tenía puesto. */
function cortadaAntesDelObjetivo(op: OperacionBitacora): boolean {
  if (!(op.profit > 0) || !op.takeProfit) return false;
  return op.lado === 'compra' ? op.precioCierre < op.takeProfit : op.precioCierre > op.takeProfit;
}

export function detectarPatrones(
  operaciones: OperacionBitacora[],
  opciones: OpcionesPatrones = {},
): PatronDetectado[] {
  const minutosRevancha = opciones.minutosRevancha ?? 15;
  const minutosCambio = opciones.minutosCambioSimbolo ?? 60;
  const rachaMinima = opciones.rachaMinima ?? 3;
  const horario = opciones.horario
    ? { desde: hhmm(opciones.horario.desde, 'horario desde'), hasta: hhmm(opciones.horario.hasta, 'horario hasta') }
    : undefined;

  const validas = operaciones.filter((o) => Number.isFinite(instante(o.abiertaEn)) && Number.isFinite(instante(o.cerradaEn)));
  const porApertura = [...validas].sort((a, b) => instante(a.abiertaEn) - instante(b.abiertaEn));
  const porCierre = [...validas].sort((a, b) => instante(a.cerradaEn) - instante(b.cerradaEn));

  const marcadas = new Map<TipoPatron, OperacionBitacora[]>();
  const marcar = (tipo: TipoPatron, op: OperacionBitacora) => {
    const lista = marcadas.get(tipo) ?? [];
    lista.push(op);
    marcadas.set(tipo, lista);
  };

  for (const op of porApertura) {
    const previa = anteriorCerrada(porCierre, op);
    if (previa && previa.profit < 0) {
      const minutos = (instante(op.abiertaEn) - instante(previa.cerradaEn)) / 60_000;
      if (op.volumen > previa.volumen) marcar('lote_tras_perdida', op);
      if (minutos <= minutosRevancha) marcar('revancha', op);
      if (op.simbolo && previa.simbolo && op.simbolo !== previa.simbolo && minutos <= minutosCambio) {
        marcar('cambio_simbolo_tras_perdida', op);
      }
    }
    if (horario) {
      const minuto = minutosDelDia(op.abiertaEn);
      if (minuto !== undefined) {
        const dentro =
          horario.desde <= horario.hasta
            ? minuto >= horario.desde && minuto < horario.hasta
            : minuto >= horario.desde || minuto < horario.hasta;
        if (!dentro) marcar('fuera_de_horario', op);
      }
    }
    if (cortadaAntesDelObjetivo(op)) marcar('ganadoras_cortadas', op);
  }

  // Rachas: pérdidas seguidas por orden de cierre. Cada racha cuenta una vez.
  let rachas = 0;
  let actual: OperacionBitacora[] = [];
  let peor: OperacionBitacora[] = [];
  const cerrarRacha = () => {
    if (actual.length >= rachaMinima) {
      rachas++;
      if (actual.length >= peor.length) peor = actual;
    }
    actual = [];
  };
  for (const op of porCierre) {
    if (op.profit < 0) actual.push(op);
    else cerrarRacha();
  }
  cerrarRacha();

  const patrones: PatronDetectado[] = [];
  const armar = (tipo: TipoPatron, titulo: string, detalle: (ops: OperacionBitacora[]) => string) => {
    const ops = marcadas.get(tipo);
    if (!ops?.length) return;
    patrones.push({
      tipo,
      titulo,
      veces: ops.length,
      operaciones: ops.slice(-10).map((o) => o.positionId),
      profit: redondear(ops.reduce((n, o) => n + o.profit, 0)),
      detalle: detalle(ops),
    });
  };

  armar('lote_tras_perdida', 'Subir el lote después de perder', (ops) =>
    `${ops.length} vez/veces se abrió con más volumen que la operación perdedora anterior.`,
  );
  armar('revancha', 'Volver a entrar enseguida después de una pérdida', (ops) =>
    `${ops.length} entrada(s) dentro de los ${minutosRevancha} minutos siguientes a una pérdida.`,
  );
  armar('cambio_simbolo_tras_perdida', 'Saltar a otro símbolo después de perder', (ops) =>
    `${ops.length} vez/veces se cambió de símbolo dentro de los ${minutosCambio} minutos de una pérdida.`,
  );
  if (rachas > 0) {
    patrones.push({
      tipo: 'racha_perdedora',
      titulo: `Rachas de ${rachaMinima} o más pérdidas seguidas`,
      veces: rachas,
      operaciones: peor.slice(-10).map((o) => o.positionId),
      profit: redondear(peor.reduce((n, o) => n + o.profit, 0)),
      detalle: `${rachas} racha(s); la más larga, ${peor.length} pérdidas seguidas (son las operaciones listadas).`,
    });
  }
  armar('fuera_de_horario', 'Operar fuera del horario del plan', (ops) =>
    `${ops.length} operación(es) abiertas fuera de ${opciones.horario?.desde}–${opciones.horario?.hasta} (hora del bróker).`,
  );
  armar('ganadoras_cortadas', 'Cerrar ganadoras antes del take profit', (ops) =>
    `${ops.length} ganadora(s) cerradas antes de llegar al TP que tenían puesto.`,
  );
  return patrones;
}

// --- Emociones contra resultados ---------------------------------------------

export interface EstadisticaEmocion {
  emocion: Emocion;
  operaciones: number;
  ganadoras: number;
  perdedoras: number;
  profit: number;
  /** % de ganadoras sobre las que tienen resultado distinto de cero. */
  tasaAcierto: number | null;
  intensidadMedia: number | null;
}

/**
 * Qué pasó con las operaciones según la emoción anotada.
 *
 * Una operación entra una vez por emoción aunque la tenga en dos momentos.
 * Si sólo tiene el texto libre viejo (`emocion`) y se reconoce, cuenta
 * también: así lo anotado antes de este cambio no se pierde.
 */
export function estadisticaPorEmocion(operaciones: OperacionBitacora[]): EstadisticaEmocion[] {
  const grupos = new Map<Emocion, { ops: OperacionBitacora[]; intensidades: number[] }>();
  for (const op of operaciones) {
    const anotacion = op.anotacion;
    if (!anotacion) continue;
    const propias = new Map<Emocion, number[]>();
    for (const e of anotacion.emociones ?? []) {
      const lista = propias.get(e.emocion) ?? [];
      if (e.intensidad !== undefined) lista.push(e.intensidad);
      propias.set(e.emocion, lista);
    }
    const libre = emocionDe(anotacion.emocion);
    if (libre && !propias.has(libre)) propias.set(libre, []);
    for (const [emocion, intensidades] of propias) {
      const grupo = grupos.get(emocion) ?? { ops: [], intensidades: [] };
      grupo.ops.push(op);
      grupo.intensidades.push(...intensidades);
      grupos.set(emocion, grupo);
    }
  }

  return [...grupos.entries()]
    .map(([emocion, { ops, intensidades }]) => {
      const ganadoras = ops.filter((o) => o.profit > 0).length;
      const perdedoras = ops.filter((o) => o.profit < 0).length;
      const conResultado = ganadoras + perdedoras;
      return {
        emocion,
        operaciones: ops.length,
        ganadoras,
        perdedoras,
        profit: redondear(ops.reduce((n, o) => n + o.profit, 0)),
        tasaAcierto: conResultado ? Math.round((ganadoras / conResultado) * 1000) / 10 : null,
        intensidadMedia: intensidades.length
          ? Math.round((intensidades.reduce((a, b) => a + b, 0) / intensidades.length) * 10) / 10
          : null,
      };
    })
    .sort((a, b) => b.operaciones - a.operaciones || a.emocion.localeCompare(b.emocion));
}

/** Lo que la lectura no puede decir. Va siempre en la respuesta: callarlo es mentir. */
export const LIMITES_PSICOTRADING = [
  'Mover el stop loss no se detecta: el historial de MT5 sólo trae el stop final de cada operación.',
  'Las horas son las del bróker, no las de tu reloj.',
];
