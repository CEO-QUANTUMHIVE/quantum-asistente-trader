import { describe, expect, it } from 'vitest';
import { faltanLimitesMinimos } from '../electron/main/trader/riesgo-minimo.js';

describe('límites mínimos para activar una estrategia', () => {
  it('una estrategia sin límites no se activa', () => {
    expect(faltanLimitesMinimos({}, {})).toEqual(['riesgo por operacion o lote maximo', 'perdida diaria maxima']);
  });
  it('con riesgo por operación o lote, y pérdida diaria, sí', () => {
    expect(faltanLimitesMinimos({ riesgoPorOperacionPct: 0.5, perdidaDiariaMaxPct: 2 }, {})).toEqual([]);
    expect(faltanLimitesMinimos({ loteMaximo: 0.1, perdidaDiariaMaxPct: 2 }, {})).toEqual([]);
    expect(faltanLimitesMinimos({ loteMaximo: 0.1 }, {})).toEqual(['perdida diaria maxima']);
  });
  it('la persona lo puede apagar en su PC', () => {
    expect(faltanLimitesMinimos({}, { QH_RIESGO_MINIMO: '0' })).toEqual([]);
  });
});
