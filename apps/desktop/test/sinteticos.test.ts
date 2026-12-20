import { describe, expect, it } from 'vitest';
import { esSintetico } from '../electron/main/trader/sinteticos.js';

describe('índices sintéticos', () => {
  it('reconoce los de Deriv y no los de mercado', () => {
    for (const s of ['Volatility 75 Index', 'Volatility 100 (1s) Index', 'Boom 1000 Index', 'Crash 500 Index', 'Step Index', 'Jump 50 Index', 'Range Break 100 Index', 'R_75', '1HZ100V']) {
      expect(esSintetico(s, '')).toBe(true);
    }
    for (const s of ['US30.cash', 'XAUUSD', 'EURUSD', 'BTCUSD', '']) expect(esSintetico(s, '')).toBe(false);
  });

  it('se suman otros nombres por configuración', () => {
    expect(esSintetico('Mi Sintetico 10', 'mi sintetico')).toBe(true);
  });
});
