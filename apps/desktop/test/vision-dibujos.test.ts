import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })) },
}));

import { TradingViewDesktop } from '../electron/main/trader/tradingview-desktop.js';

/**
 * Prueba de la 0.7.2 (21/12/2026): el asistente decía que no veía un Fibonacci
 * que estaba dibujado y marcaba mal el 50 %. Ahora lee los dibujos con sus
 * puntos y tira el Fibonacci entre los precios exactos de un swing. Como el JS
 * corre en TradingView, estos tests lo ejecutan contra un gráfico falso.
 */

async function ejecutarComoLaPagina(expresion: string, chart: unknown): Promise<any> {
  const ventana = { TradingViewApi: { _activeChartWidgetWV: { value: () => chart } } };
  return new Function('window', `return ${expresion};`)(ventana);
}

function capturar(tv: TradingViewDesktop): string[] {
  const expresiones: string[] = [];
  (tv as unknown as { evaluar: unknown }).evaluar = async (e: string) => {
    expresiones.push(e);
    return null;
  };
  return expresiones;
}

describe('leer los dibujos de la persona', () => {
  it('devuelve tipo y puntos (precio y hora) de cada dibujo', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.leerDibujosConPuntos();
    const chart = {
      getAllShapes: () => [{ id: 'f1', name: 'fib_retracement' }, { id: 'h1', name: 'horizontal_line' }],
      getShapeById: (id: string) => ({
        getPoints: () =>
          id === 'f1'
            ? [{ time: 1766300000, price: 44120 }, { time: 1766310000, price: 44380 }]
            : [{ time: 1766300000, price: 44200 }],
        getProperties: () => ({ text: id === 'h1' ? 'soporte' : '' }),
      }),
    };
    const r = await ejecutarComoLaPagina(expresiones[0]!, chart);
    expect(r.success).toBe(true);
    expect(r.dibujos[0]).toEqual({
      id: 'f1',
      type: 'fib_retracement',
      text: '',
      puntos: [{ time: 1766300000, price: 44120 }, { time: 1766310000, price: 44380 }],
    });
    expect(r.dibujos[1].text).toBe('soporte');
  });

  it('si un dibujo no da sus puntos, igual aparece', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.leerDibujosConPuntos();
    const chart = {
      getAllShapes: () => [{ id: 'x', name: 'brush' }],
      getShapeById: () => { throw new Error('no'); },
    };
    const r = await ejecutarComoLaPagina(expresiones[0]!, chart);
    expect(r.dibujos).toEqual([{ id: 'x', type: 'brush', text: '', puntos: [] }]);
  });
});

describe('Fibonacci entre los precios exactos de un swing', () => {
  function grafico() {
    // [time, open, high, low, close]: el minimo 100 en 1000 y el maximo 120 en 1120.
    const velas = [
      [1000, 101, 104, 100, 103],
      [1060, 103, 110, 102, 109],
      [1120, 109, 120, 108, 118],
      [1180, 118, 119, 112, 113],
    ];
    const creadas: Array<{ puntos: unknown[]; opciones: Record<string, unknown> }> = [];
    const formas = [{ id: 'vieja' }];
    const chart = {
      _chartWidget: { model: () => ({ mainSeries: () => ({ bars: () => ({
        lastIndex: () => velas.length - 1, firstIndex: () => 0, valueAt: (i: number) => velas[i],
      }) }) }) },
      getAllShapes: () => formas.slice(),
      createMultipointShape: async (puntos: unknown[], opciones: Record<string, unknown>) => {
        creadas.push({ puntos, opciones });
        formas.push({ id: 'nueva' });
      },
    };
    return { chart, creadas };
  }

  it('usa la hora de la vela que tiene ese minimo y ese maximo', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.dibujarFibonacciPorPrecios(100, 120, 'Swing');
    const { chart, creadas } = grafico();
    const r = await ejecutarComoLaPagina(expresiones[0]!, chart);
    expect(r.success).toBe(true);
    expect(r.cincuenta).toBe(110);
    expect(creadas[0]!.puntos).toEqual([{ time: 1000, price: 100 }, { time: 1120, price: 120 }]);
    expect(creadas[0]!.opciones['shape']).toBe('fib_retracement');
  });

  it('con un precio que no es maximo ni minimo de ninguna vela no dibuja nada', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.dibujarFibonacciPorPrecios(100, 121.5, 'Swing');
    const { chart, creadas } = grafico();
    const r = await ejecutarComoLaPagina(expresiones[0]!, chart);
    expect(r.success).toBe(false);
    expect(creadas).toHaveLength(0);
  });
});
