import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })) },
}));

import { ejecutarHerramientas } from '../electron/main/herramientas.js';
import { ErrorMt5, ErrorTradingView, ErrorValidacion } from '../electron/main/errores-rpc.js';
import type { NavegadorQuantum } from '../electron/main/navegador.js';

function navegadorFalso(): NavegadorQuantum {
  return {} as NavegadorQuantum;
}

async function ejecutarUna(nombre: string, args: Record<string, unknown>, trader: unknown) {
  const [respuesta] = await ejecutarHerramientas(
    [{ id: '1', name: nombre, args }],
    navegadorFalso(),
    { trader: trader as never },
  );
  return respuesta;
}

describe('errores RPC tipados', () => {
  it('clasifica ErrorValidacion como VALIDATION_ERROR', async () => {
    const trader = { cambiarSimbolo: async () => { throw new ErrorValidacion('Símbolo inválido.'); } };
    const r = await ejecutarUna('trader_cambiar_simbolo', { simbolo: '???' }, trader);
    expect(r?.response).toEqual({
      error: { ok: false, tipo: 'VALIDATION_ERROR', tool: 'trader_cambiar_simbolo', trace_id: '', mensaje: 'Símbolo inválido.' },
    });
  });

  it('clasifica ErrorTradingView como TRADINGVIEW_ERROR', async () => {
    const trader = { estadoGrafico: async () => { throw new ErrorTradingView('TradingView no responde.'); } };
    const r = await ejecutarUna('trader_estado_grafico', {}, trader);
    expect(r?.response).toEqual({
      error: { ok: false, tipo: 'TRADINGVIEW_ERROR', tool: 'trader_estado_grafico', trace_id: '', mensaje: 'TradingView no responde.' },
    });
  });

  it('clasifica ErrorMt5 como MT5_ERROR', async () => {
    const trader = { estadoMt5: async () => { throw new ErrorMt5('El puente MT5 no contesta.'); } };
    const r = await ejecutarUna('trader_estado_mt5', {}, trader);
    expect(r?.response).toEqual({
      error: { ok: false, tipo: 'MT5_ERROR', tool: 'trader_estado_mt5', trace_id: '', mensaje: 'El puente MT5 no contesta.' },
    });
  });

  it('un error generico (no clasificado) cae en ELECTRON_ERROR', async () => {
    const trader = { estadoGrafico: async () => { throw new Error('undefined is not a function'); } };
    const r = await ejecutarUna('trader_estado_grafico', {}, trader);
    expect(r?.response).toEqual({
      error: { ok: false, tipo: 'ELECTRON_ERROR', tool: 'trader_estado_grafico', trace_id: '', mensaje: 'undefined is not a function' },
    });
  });

  it('propaga el trace_id recibido en args hasta el error tipado', async () => {
    const trader = { cambiarSimbolo: async () => { throw new ErrorValidacion('Símbolo inválido.'); } };
    const r = await ejecutarUna('trader_cambiar_simbolo', { simbolo: '???', _trace_id: 'TRADER-A82F' }, trader);
    expect(r?.response).toMatchObject({ error: { trace_id: 'TRADER-A82F' } });
  });

  it('una llamada exitosa no lleva tipo ni trace_id, solo output', async () => {
    const trader = { estadoGrafico: async () => ({ symbol: 'NASDAQ:AAPL' }) };
    const r = await ejecutarUna('trader_estado_grafico', {}, trader);
    expect(r?.response).toEqual({ output: JSON.stringify({ symbol: 'NASDAQ:AAPL' }) });
  });

  it('rechaza técnicamente una mutación que no trae evidencia observable', async () => {
    const trader = { eliminarAlertas: async () => ({ success: true }) };
    const r = await ejecutarUna('trader_eliminar_alertas', { confirmado: true }, trader);
    expect(r?.response).toMatchObject({
      error: { tipo: 'ELECTRON_ERROR', tool: 'trader_eliminar_alertas' },
    });
  });

  it('acepta una mutación cuando la relectura vino verificada', async () => {
    const trader = { eliminarAlertas: async () => ({ success: true, verificado: true }) };
    const r = await ejecutarUna('trader_eliminar_alertas', { confirmado: true }, trader);
    expect(r?.response).toEqual({ output: JSON.stringify({ success: true, verificado: true }) });
  });
});
