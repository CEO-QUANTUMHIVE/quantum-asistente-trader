import type { LimitesEstrategia } from './limites-estrategia.js';

/**
 * Lo mínimo que tiene que tener una estrategia para activarse: cuánto se
 * arriesga por operación (porcentaje o lote máximo) y cuánto se puede perder en
 * el día. Sin eso, una estrategia "sin límites" servía para saltear el bloqueo
 * de órdenes (prueba en la PC, 20/12/2026).
 *
 * QH_RIESGO_MINIMO=0 lo apaga. Es una variable de la PC: la pone la persona,
 * no el asistente.
 */
export function faltanLimitesMinimos(limites: LimitesEstrategia, env: NodeJS.ProcessEnv = process.env): string[] {
  if (env['QH_RIESGO_MINIMO'] === '0') return [];
  const faltan: string[] = [];
  if (!(Number(limites.riesgoPorOperacionPct) > 0) && !(Number(limites.loteMaximo) > 0)) {
    faltan.push('riesgo por operacion o lote maximo');
  }
  if (!(Number(limites.perdidaDiariaMaxPct) > 0)) faltan.push('perdida diaria maxima');
  return faltan;
}
