/**
 * Velas de MT5 a un CSV en la PC, para la fábrica de estrategias.
 *
 * El motor de voz pedía 30 días de velas por RPC y fallaba ("el MCP no devolvio
 * una lista de velas en history", prueba de la 0.7.1): la respuesta de un RPC de
 * LiveKit no puede pasar de 15 KB, y además los argumentos iban como lista. La
 * app pide la historia al MCP en tramos, la escribe en el formato de
 * QH_ExportarVelas y le devuelve al motor solo la ruta (el motor corre en la
 * misma PC).
 */

export const TEMPORALIDADES: Record<string, number> = {
  M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440,
};

/** Tramos de pedido: unas 3.000 velas por llamada. */
export function tramos(desde: Date, hasta: Date, temporalidad: string): Array<[Date, Date]> {
  const minutos = TEMPORALIDADES[temporalidad];
  if (!minutos) throw new Error(`temporalidad: una de ${Object.keys(TEMPORALIDADES).join(', ')}`);
  const paso = Math.max(1, Math.floor((3000 * minutos) / 1440)) * 86_400_000;
  const salida: Array<[Date, Date]> = [];
  for (let t = desde.getTime(); t < hasta.getTime(); t += paso) {
    salida.push([new Date(t), new Date(Math.min(t + paso, hasta.getTime()))]);
  }
  return salida;
}

/** La lista de velas de una respuesta de get_chart_history. */
export function velasDe(dato: unknown): Array<Record<string, unknown>> {
  let d: unknown = dato;
  for (let i = 0; i < 3 && d && typeof d === 'object' && !Array.isArray(d); i++) {
    const o = d as Record<string, unknown>;
    d = o['history'] ?? o['rates'] ?? o['result'] ?? o['data'];
  }
  if (!Array.isArray(d)) throw new Error('MT5 no devolvio una lista de velas en history');
  return d.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object');
}

function campo(v: Record<string, unknown>, ...claves: string[]): unknown {
  for (const c of claves) if (v[c] !== undefined) return v[c];
  return undefined;
}

/** CSV en el formato de QH_ExportarVelas; sin repetidas y en orden. */
export function csvDeVelas(simbolo: string, temporalidad: string, punto: number | null, velas: Array<Record<string, unknown>>): string {
  const porTiempo = new Map<string, Record<string, unknown>>();
  for (const v of velas) porTiempo.set(String(campo(v, 'time', 't')), v);
  const filas = [...porTiempo.values()].sort((a, b) => {
    const x = campo(a, 'time', 't');
    const y = campo(b, 'time', 't');
    return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
  });
  const conSpread = filas.length > 0 && filas.every((v) => typeof v['spread'] === 'number');
  const lineas = [
    `#symbol=${simbolo}`,
    `#timeframe=${temporalidad}`,
    ...(punto ? [`#point=${punto}`] : []),
    `time,open,high,low,close,tick_volume${conSpread ? ',spread' : ''}`,
  ];
  for (const v of filas) {
    const t = campo(v, 'time', 't');
    lineas.push(
      [
        String(t).replace(/,/g, ' '),
        campo(v, 'open', 'o'), campo(v, 'high', 'h'), campo(v, 'low', 'l'), campo(v, 'close', 'c'),
        campo(v, 'tick_volume', 'volume') ?? 0,
        ...(conSpread ? [v['spread']] : []),
      ].join(','),
    );
  }
  return lineas.join('\n') + '\n';
}

export function nombreDeArchivo(simbolo: string, temporalidad: string): string {
  return `${simbolo.replace(/[^A-Za-z0-9._ ()-]/g, '_')}_${temporalidad}.csv`;
}
