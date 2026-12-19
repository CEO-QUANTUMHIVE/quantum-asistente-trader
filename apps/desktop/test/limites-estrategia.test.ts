import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AlmacenLimites,
  configuracionDeEstrategia,
  dentroDelHorario,
  evaluarLimites,
  mismoActivo,
} from '../electron/main/trader/limites-estrategia.js';

const cuenta = { balance: 10_000, equity: 9_900, resultadoCerradoHoy: -50, operacionesHoy: 2, valorPunto: 0.01, punto: 0.01, bid: 40_000, ask: 40_001 };
const config = configuracionDeEstrategia({
  activos: ['US30'],
  limites: {
    riesgoPorOperacionPct: 1, perdidaDiariaMaxPct: 5, drawdownMaxPct: 10, loteMaximo: 2, operacionesMaxDia: 3,
    stopLossObligatorio: true, ratioMinimo: 2, horario: [{ desde: '09:30', hasta: '11:00', zona: 'America/New_York' }],
  },
  limitesPorActivo: [{ activo: 'US30', loteMaximo: 1 }],
});
// 10:00 en Nueva York
const base = { estrategia: 'Bollinger', config, cuenta, balanceReferencia: 10_000, ahora: new Date('2026-12-18T15:00:00Z') };
// 100 puntos de stop con 1 lote: 10.000 puntos x 0,01 = 100, el 1% del saldo.
const buena = { simbolo: 'US30.cash', lado: 'compra' as const, cantidad: 1, stopLoss: 39_901, takeProfit: 40_201 };

describe('limites de la estrategia activa', () => {
  it('deja pasar la orden que cumple todo y dice cuánto arriesga', () => {
    const r = evaluarLimites({ ...base, orden: buena });
    expect(r.permitida).toBe(true);
    expect(r.medido['riesgoPct']).toBe(1);
  });

  it('el ajuste por activo pisa el general', () => {
    const r = evaluarLimites({ ...base, orden: { ...buena, cantidad: 1.5 } });
    expect(r.violaciones.join(' ')).toMatch(/máximo de la estrategia \(1\)/);
  });

  it('frena activo ajeno, fuera de horario y de más operaciones', () => {
    expect(evaluarLimites({ ...base, orden: { ...buena, simbolo: 'NAS100' } }).violaciones.join(' ')).toMatch(/no está entre los activos/);
    expect(evaluarLimites({ ...base, ahora: new Date('2026-12-18T20:00:00Z'), orden: buena }).violaciones.join(' ')).toMatch(/Fuera del horario/);
    expect(evaluarLimites({ ...base, cuenta: { ...cuenta, operacionesHoy: 3 }, orden: buena }).violaciones.join(' ')).toMatch(/operaciones hoy/);
  });

  it('frena si el stop podría pasar la pérdida diaria o el drawdown', () => {
    const r = evaluarLimites({ ...base, cuenta: { ...cuenta, equity: 9_050 }, orden: buena });
    expect(r.violaciones.join(' ')).toMatch(/pérdida diaria/);
    expect(r.violaciones.join(' ')).toMatch(/drawdown/);
  });

  it('sin datos de MT5, un límite puesto frena la orden', () => {
    expect(evaluarLimites({ ...base, cuenta: null, orden: buena }).permitida).toBe(false);
  });

  it('sin estrategia activa no limita nada', () => {
    const r = evaluarLimites({ ...base, estrategia: null, config: null, cuenta: null, orden: { simbolo: 'X', lado: 'compra', cantidad: 50 } });
    expect(r.permitida).toBe(true);
  });

  it('reconoce el sufijo del bróker sin confundir activos', () => {
    expect(mismoActivo('US30', 'US300')).toBe(false);
    expect(mismoActivo('EURUSD', 'EURUSDm')).toBe(true);
    expect(dentroDelHorario([{ desde: '22:00', hasta: '02:00', zona: 'UTC' }], new Date('2026-12-18T23:30:00Z'))).toBe(true);
  });

  it('guarda la estrategia activa y el primer saldo de cada cuenta', async () => {
    const almacen = new AlmacenLimites(join(await mkdtemp(join(tmpdir(), 'limites-')), 'l.json'));
    await almacen.activar('Bollinger');
    expect(await almacen.estrategiaActiva()).toBe('Bollinger');
    expect(await almacen.referencia('123', 10_000)).toBe(10_000);
    expect(await almacen.referencia('123', 8_000)).toBe(10_000);
  });
});
