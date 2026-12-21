import { mismoActivo } from './limites-estrategia.js';
import { esSintetico } from './sinteticos.js';

/**
 * Lo que se le agrega a una lectura de MT5 antes de dársela al modelo, para que
 * no tenga que adivinar (prueba en la PC, 20/12/2026):
 * - el nombre del símbolo en este bróker ("US30" es "US30.cash" en FTMO);
 * - el spread con su unidad (dijo "cinco centavos" de un spread de 49 puntos);
 * - si el mercado está abierto y qué hora es en Nueva York (un domingo dio el
 *   precio del viernes como actual y dijo que era la apertura).
 */

/** El nombre del bróker que corresponde a lo que pidió el modelo, si hay uno solo. */
export function resolverSimbolo(pedido: string, nombres: readonly string[]): string | null {
  const limpio = pedido.trim();
  if (!limpio) return null;
  const igual = nombres.find((n) => n.toUpperCase() === limpio.toUpperCase());
  if (igual) return igual;
  // "US30 cash" dictado es "US30.cash": se comparan sin espacios ni puntos.
  const compacto = (x: string) => x.toUpperCase().replace(/[\s._-]+/g, '');
  const sinSeparadores = nombres.filter((n) => compacto(n) === compacto(limpio));
  if (sinSeparadores.length === 1) return sinSeparadores[0]!;
  const parecidos = nombres.filter((n) => mismoActivo(limpio, n));
  return parecidos.length === 1 ? parecidos[0]! : null;
}

/** Los nombres que trae get_marketwatch_symbols sin filtro. */
export function nombresDeLaLista(dato: unknown): string[] {
  const lista = (dato as { symbols?: unknown })?.symbols;
  if (!Array.isArray(lista)) return [];
  return lista
    .map((s) => (s && typeof s === 'object' ? (s as Record<string, unknown>)['symbol'] ?? (s as Record<string, unknown>)['name'] : s))
    .filter((n): n is string => typeof n === 'string' && n.length > 0);
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const CRIPTO = /^(BTC|ETH|XRP|LTC|SOL|ADA|DOGE|BNB)/i;

function horaEn(zona: string, ahora: Date): { dia: number; minutos: number; texto: string } {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ahora);
  const valor = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(valor('weekday'));
  const h = Number(valor('hour'));
  const m = Number(valor('minute'));
  return { dia, minutos: h * 60 + m, texto: `${valor('hour')}:${valor('minute')}` };
}

export type ContextoMercado = {
  horaNuevaYork: string;
  diaNuevaYork: string;
  /** Horario típico de CFD de índices, oro y divisas: domingo 18 a viernes 17 (NY), con corte diario 17 a 18. */
  mercadoAbierto: boolean;
  /** Bolsa de Nueva York (acciones del Dow): 9:30 a 16 de lunes a viernes. */
  bolsaNuevaYork: 'antes de la apertura' | 'abierta' | 'cerrada';
  /** Índice sintético (Deriv): 24/7. */
  sintetico: boolean;
  nota: string;
};

export function contextoDeMercado(ahora: Date, simbolo = ''): ContextoMercado {
  const ny = horaEn('America/New_York', ahora);
  const habil = ny.dia >= 1 && ny.dia <= 5;
  const sintetico = esSintetico(simbolo);
  const cripto = CRIPTO.test(simbolo);
  const cerradoFinDeSemana =
    ny.dia === 6 || (ny.dia === 0 && ny.minutos < 18 * 60) || (ny.dia === 5 && ny.minutos >= 17 * 60);
  const corteDiario = ny.minutos >= 17 * 60 && ny.minutos < 18 * 60;
  const mercadoAbierto = sintetico || cripto || !(cerradoFinDeSemana || corteDiario);
  const bolsaNuevaYork =
    !habil || ny.minutos >= 16 * 60 ? 'cerrada' : ny.minutos < 9 * 60 + 30 ? 'antes de la apertura' : 'abierta';
  const nota = sintetico
    ? 'Índice sintético: opera 24/7, el precio es de ahora. La bolsa de Nueva York no lo afecta.'
    : mercadoAbierto
    ? 'Mercado abierto: el precio es de ahora.'
    : cerradoFinDeSemana
      ? 'Mercado cerrado por el fin de semana: el precio es el último del cierre del viernes, no uno de ahora. Decilo así.'
      : 'Mercado en el corte diario (17 a 18 de Nueva York): el precio es el del último tick.';
  return { horaNuevaYork: ny.texto, diaNuevaYork: DIAS[ny.dia] ?? '', mercadoAbierto, bolsaNuevaYork, sintetico, nota };
}

/** A cada símbolo con bid y ask le agrega el spread en precio, y la unidad al de MT5. */
export function anotarSpread(dato: unknown): unknown {
  const lista = (dato as { symbols?: unknown })?.symbols;
  if (!Array.isArray(lista)) return dato;
  for (const s of lista) {
    if (!s || typeof s !== 'object') continue;
    const r = s as Record<string, unknown>;
    const bid = Number(r['bid']);
    const ask = Number(r['ask']);
    if (Number.isFinite(bid) && Number.isFinite(ask) && ask >= bid) {
      r['spreadEnPrecio'] = Number((ask - bid).toFixed(6));
    }
    if (typeof r['spread'] === 'number') {
      r['spreadPuntos'] = r['spread'];
      r['spreadUnidad'] = 'spread y spreadPuntos van en puntos del bróker; spreadEnPrecio es la diferencia ask menos bid en precio';
    }
  }
  return dato;
}

export const LECTURAS_DE_PRECIO = new Set([
  'get_marketwatch_symbols',
  'get_chart_history',
  'get_chart_ticks_history',
  'marketdata_symbol_get',
  'marketdata_symbol_history',
]);
