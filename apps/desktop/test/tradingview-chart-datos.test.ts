import { describe, expect, it, vi } from 'vitest';
import { TradingViewDesktop } from '../electron/main/trader/tradingview-desktop.js';

function capturar(tv: TradingViewDesktop): string[] {
  const expresiones: string[] = [];
  (tv as unknown as { evaluar: (expresion: string) => Promise<unknown> }).evaluar = async (expresion) => {
    expresiones.push(expresion);
    return null;
  };
  return expresiones;
}

async function ejecutar(expresion: string, chart: unknown, extras: Record<string, unknown> = {}): Promise<unknown> {
  const window = {
    TradingViewApi: { _activeChartWidgetWV: { value: () => chart } },
    ...extras,
  };
  return new Function('window', `return ${expresion};`)(window) as Promise<unknown>;
}

function chartConVelas() {
  const velas = [
    [1000, 10, 12, 9, 11, 100],
    [1060, 11, 15, 10, 14, 200],
    [1120, 14, 14.5, 13, 13.5, 300],
  ];
  const bars = {
    firstIndex: () => 0,
    lastIndex: () => velas.length - 1,
    valueAt: (indice: number) => velas[indice],
    size: () => velas.length,
  };
  return {
    symbol: () => 'OANDA:XAUUSD',
    resolution: () => '15',
    chartType: () => 1,
    getAllStudies: () => [],
    getVisibleRange: () => ({ from: 1000, to: 1120 }),
    getVisibleBarsRange: () => ({ firstBar: 0, lastBar: 2 }),
    _chartWidget: {
      model: () => ({
        mainSeries: () => ({ bars: () => bars }),
        model: () => ({ dataSources: () => [] }),
      }),
    },
  };
}

describe('capacidades chart ejecutadas como CDP', () => {
  it('cambia el tipo por nombre sin dejar variables sin interpolar', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.cambiarTipoGrafico('HeikinAshi');
    const setChartType = vi.fn();

    const resultado = await ejecutar(expresiones[0]!, {
      setChartType,
    }) as { success: boolean; type_num: number };

    expect(resultado).toEqual({ success: true, chart_type: 'HeikinAshi', type_num: 8 });
    expect(setChartType).toHaveBeenCalledWith(8);
  });

  it('rechaza tipos desconocidos antes de enviarlos a TradingView', async () => {
    const tv = new TradingViewDesktop();
    await expect(tv.cambiarTipoGrafico('Inventado')).rejects.toThrow(/desconocido/i);
  });

  it('lee el rango visible real', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.rangoVisible();

    await expect(ejecutar(expresiones[0]!, chartConVelas())).resolves.toEqual({
      success: true,
      visible_range: { from: 1000, to: 1120 },
      bars_range: { firstBar: 0, lastBar: 2 },
    });
  });
});

describe('capacidades de datos ejecutadas como CDP', () => {
  it('extrae OHLCV puro y respeta el límite solicitado', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.ohlcvAcotado(2);

    const resultado = await ejecutar(expresiones[0]!, chartConVelas()) as {
      success: boolean;
      bar_count: number;
      bars: Array<Record<string, number>>;
    };

    expect(resultado.success).toBe(true);
    expect(resultado.bar_count).toBe(2);
    expect(resultado.bars).toEqual([
      { time: 1060, open: 11, high: 15, low: 10, close: 14, volume: 200 },
      { time: 1120, open: 14, high: 14.5, low: 13, close: 13.5, volume: 300 },
    ]);
  });

  it('impide pedir más de 500 velas', async () => {
    const tv = new TradingViewDesktop();
    await expect(tv.ohlcvAcotado(501)).rejects.toThrow(/500/);
  });

  it('distingue instancias de estudios y descarta valores vacíos', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturar(tv);
    await tv.valoresEstudiosActuales();
    const fuente = {
      id: () => 'ema-20',
      metaInfo: () => ({ description: 'EMA' }),
      inputs: () => ({ length: 20 }),
      dataWindowView: () => ({
        items: () => [
          { _title: 'EMA', _value: '53180.5' },
          { _title: 'Signal', _value: '∅' },
        ],
      }),
    };
    const chart = {
      _chartWidget: { model: () => ({ model: () => ({ dataSources: () => [fuente] }) }) },
    };

    await expect(ejecutar(expresiones[0]!, chart)).resolves.toEqual({
      success: true,
      study_count: 1,
      studies: [{ id: 'ema-20', name: 'EMA', inputs: { length: 20 }, values: { EMA: '53180.5' } }],
    });
  });

  it('restaura el símbolo original después de leer una cotización puntual', async () => {
    vi.useFakeTimers();
    try {
      let symbol = 'OANDA:XAUUSD';
      const setSymbol = vi.fn((nuevo: string) => { symbol = nuevo; });
      const bars = {
        lastIndex: () => 0,
        valueAt: () => [1120, 100, 110, 90, 105, 300],
      };
      const chart = {
        symbol: () => symbol,
        setSymbol,
        symbolExt: () => ({ symbol, exchange: symbol.split(':')[0] }),
        _chartWidget: { model: () => ({ mainSeries: () => ({ bars: () => bars }) }) },
      };
      const tv = new TradingViewDesktop();
      (tv as unknown as { evaluar: (expresion: string) => Promise<unknown> }).evaluar = async (expresion) => ejecutar(expresion, chart);

      const pendiente = tv.quoteReal('NASDAQ:AAPL');
      await vi.advanceTimersByTimeAsync(1000);
      const resultado = await pendiente as { success: boolean; quote: { symbol: string; last: number } };

      expect(resultado.success).toBe(true);
      expect(resultado.quote).toMatchObject({ symbol: 'NASDAQ:AAPL', last: 105 });
      expect(setSymbol).toHaveBeenNthCalledWith(1, 'NASDAQ:AAPL', {});
      expect(setSymbol).toHaveBeenNthCalledWith(2, 'OANDA:XAUUSD', {});
      expect(symbol).toBe('OANDA:XAUUSD');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('búsqueda de símbolos', () => {
  it('usa el fetch inyectado, codifica el query y limpia resaltados HTML', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        symbols: [{ symbol: '<em>AAPL</em>', description: 'Apple <em>Inc</em>', exchange: 'NASDAQ', type: 'stock' }],
      }),
    })) as unknown as typeof fetch;
    const tv = new TradingViewDesktop(fetchImpl);

    const resultado = await tv.buscarSimbolos('Apple Inc', 'stock') as {
      count: number;
      results: Array<Record<string, string>>;
    };

    expect(resultado.count).toBe(1);
    expect(resultado.results[0]).toMatchObject({ symbol: 'AAPL', description: 'Apple Inc', full_name: 'NASDAQ:AAPL' });
    expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining('text=Apple+Inc'), expect.any(Object));
  });
});
