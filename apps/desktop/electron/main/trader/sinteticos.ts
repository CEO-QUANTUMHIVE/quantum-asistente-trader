/**
 * Índices sintéticos (Deriv en MT5): operan 24/7, sin fin de semana ni corte
 * diario. Misma lista que `motor_de_voz/bots/sinteticos.py`. Otros nombres se
 * suman con QH_SIMBOLOS_24_7 (principios de nombre separados por coma).
 */
const DERIV =
  /^(volatility|boom|crash|jump|step|range break|dex|drift switch|trek|hybrid|vol over|daily reset|spot volatility|bull market|bear market|multi step|skew step|gainx|painx|swing|r_\d+$|1hz\d+v$)/i;

export function esSintetico(simbolo: string, extra: string = process.env['QH_SIMBOLOS_24_7'] ?? ''): boolean {
  const nombre = String(simbolo ?? '').trim().replace(/\s+/g, ' ');
  if (!nombre) return false;
  if (DERIV.test(nombre)) return true;
  return extra
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .some((p) => p && nombre.toLowerCase().startsWith(p));
}
