import { describe, expect, it } from 'vitest';
import { csvDeVelas, nombreDeArchivo, tramos, velasDe } from '../electron/main/trader/exportar-velas.js';

describe('exportar velas para la fábrica', () => {
  it('parte 30 días de M5 en pocos tramos y cubre todo el rango', () => {
    const desde = new Date('2026-11-20T00:00:00Z');
    const hasta = new Date('2026-12-20T00:00:00Z');
    const t = tramos(desde, hasta, 'M5');
    expect(t.length).toBeGreaterThan(1);
    expect(t[0]![0].getTime()).toBe(desde.getTime());
    expect(t.at(-1)![1].getTime()).toBe(hasta.getTime());
    expect(() => tramos(desde, hasta, 'M7')).toThrow();
  });

  it('lee history y arma el CSV del exportador, sin repetidas y con spread', () => {
    const velas = velasDe({ history: [
      { time: 2, open: 1, high: 2, low: 0.5, close: 1.5, tick_volume: 3, spread: 20 },
      { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, tick_volume: 3, spread: 22 },
      { time: 2, open: 1, high: 2, low: 0.5, close: 1.5, tick_volume: 3, spread: 20 },
    ] });
    const csv = csvDeVelas('US30.cash', 'M5', 0.01, velas);
    const lineas = csv.trim().split('\n');
    expect(lineas.slice(0, 4)).toEqual(['#symbol=US30.cash', '#timeframe=M5', '#point=0.01', 'time,open,high,low,close,tick_volume,spread']);
    expect(lineas.slice(4)).toEqual(['1,1,2,0.5,1.5,3,22', '2,1,2,0.5,1.5,3,20']);
    expect(() => velasDe({ error: 'x' })).toThrow(/history/);
    expect(nombreDeArchivo('Volatility 75 (1s) Index', 'M1')).toBe('Volatility 75 (1s) Index_M1.csv');
  });
});
