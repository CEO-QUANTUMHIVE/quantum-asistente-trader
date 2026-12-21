import { describe, expect, it } from 'vitest';
import { anotarSpread, contextoDeMercado, nombresDeLaLista, resolverSimbolo } from '../electron/main/trader/lectura-mt5.js';

describe('lectura de MT5', () => {
  it('US30 se resuelve al nombre del bróker, sin confundirlo con US300', () => {
    expect(resolverSimbolo('US30', ['US30.cash', 'US300', 'XAUUSD'])).toBe('US30.cash');
    expect(resolverSimbolo('us30.cash', ['US30.cash'])).toBe('US30.cash');
    expect(resolverSimbolo('US30', ['US30.cash', 'US30m'])).toBeNull();
    expect(resolverSimbolo('NAS100', ['US30.cash'])).toBeNull();
  });

  it('saca los nombres de la lista de Observación', () => {
    expect(nombresDeLaLista({ symbols: [{ symbol: 'US30.cash' }, { name: 'XAUUSD' }, {}] })).toEqual(['US30.cash', 'XAUUSD']);
    expect(nombresDeLaLista('nada')).toEqual([]);
  });

  it('el spread lleva su unidad y el valor en precio', () => {
    const dato = anotarSpread({ symbols: [{ symbol: 'XAUUSD', bid: 2650.1, ask: 2650.59, spread: 49 }] }) as {
      symbols: Array<Record<string, unknown>>;
    };
    expect(dato.symbols[0]!['spreadPuntos']).toBe(49);
    expect(dato.symbols[0]!['spreadEnPrecio']).toBeCloseTo(0.49, 6);
  });

  it('domingo 10 de la mañana en Nueva York: mercado cerrado y sin apertura', () => {
    const c = contextoDeMercado(new Date('2026-12-20T15:00:00Z'), 'US30.cash');
    expect(c.diaNuevaYork).toBe('domingo');
    expect(c.mercadoAbierto).toBe(false);
    expect(c.bolsaNuevaYork).toBe('cerrada');
    expect(c.nota).toMatch(/viernes/);
  });

  it('lunes 9:45 en Nueva York: abierto y la bolsa abierta', () => {
    const c = contextoDeMercado(new Date('2026-12-21T14:45:00Z'), 'US30.cash');
    expect(c.mercadoAbierto).toBe(true);
    expect(c.bolsaNuevaYork).toBe('abierta');
    expect(c.horaNuevaYork).toBe('09:45');
  });

  it('domingo 19 de Nueva York ya abrió; el corte diario cierra', () => {
    expect(contextoDeMercado(new Date('2026-12-21T00:00:00Z')).mercadoAbierto).toBe(true);
    expect(contextoDeMercado(new Date('2026-12-21T22:30:00Z')).mercadoAbierto).toBe(false);
    expect(contextoDeMercado(new Date('2026-12-20T15:00:00Z'), 'BTCUSD').mercadoAbierto).toBe(true);
  });

  it('los sintéticos de Deriv están abiertos el domingo', () => {
    const c = contextoDeMercado(new Date('2026-12-20T15:00:00Z'), 'Volatility 75 Index');
    expect(c.mercadoAbierto).toBe(true);
    expect(c.sintetico).toBe(true);
    expect(c.nota).toMatch(/24\/7/);
  });

  it('resuelve nombres largos de Deriv sin mezclar el de 1 segundo', () => {
    const nombres = ['Volatility 75 Index', 'Volatility 75 (1s) Index', 'Volatility 100 Index'];
    expect(resolverSimbolo('volatility 75 index', nombres)).toBe('Volatility 75 Index');
    expect(resolverSimbolo('Volatility 75', nombres)).toBe('Volatility 75 Index');
    expect(resolverSimbolo('Volatility 10', nombres)).toBeNull();
  });
});

describe('símbolo dictado con espacio', () => {
  it('"US30 cash" es US30.cash', () => {
    expect(resolverSimbolo('US30 cash', ['US30.cash', 'US300.cash'])).toBe('US30.cash');
  });
});
