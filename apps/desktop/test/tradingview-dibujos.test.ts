import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })) },
}));

import { ServicioTrader } from '../electron/main/trader/servicio.js';
import { TradingViewDesktop } from '../electron/main/trader/tradingview-desktop.js';

/**
 * El JS de las herramientas de dibujo viaja a TradingView como un string y se
 * ejecuta allá, así que el compilador nunca lo mira. Eso dejó pasar un bug
 * que rompió las dos herramientas de posición desde el día que se
 * escribieron: `entrada`, `sl` y `tp` se usaban como variables sueltas sin
 * haberse interpolado nunca, y la página tiraba `ReferenceError: entrada is
 * not defined` antes de dibujar nada. Los 66 tests que había no lo vieron
 * porque ninguno ejecuta ese string.
 *
 * Estos tests lo corren de verdad, contra un gráfico de mentira.
 */

/** Chart falso con velas reales, para probar el resolver que comparten tendencia/fibonacci/rectángulo. */
function graficoConVelas() {
  // [time, open, high, low, close]
  const velas = [
    [1000, 10, 12, 9, 11],
    [1060, 11, 15, 10, 14],
    [1120, 14, 14.5, 13, 13.5],
  ];
  const creadas: Array<{ puntos: unknown[]; opciones: Record<string, unknown> }> = [];
  const formas = [{ id: 'forma-vieja' }];
  const chart = {
    _chartWidget: {
      model: () => ({
        mainSeries: () => ({
          bars: () => ({
            lastIndex: () => velas.length - 1,
            firstIndex: () => 0,
            valueAt: (i: number) => velas[i],
          }),
        }),
      }),
    },
    getAllShapes: () => formas.slice(),
    createShape: async (_punto: unknown, _opciones: Record<string, unknown>) => {
      formas.push({ id: 'forma-nueva' });
    },
    createMultipointShape: async (puntos: unknown[], opciones: Record<string, unknown>) => {
      creadas.push({ puntos, opciones });
      formas.push({ id: 'forma-nueva' });
    },
  };
  return { chart, creadas };
}

function graficoFalso(pricescale = 100) {
  const creadas: Array<{ punto: Record<string, number>; opciones: Record<string, unknown> }> = [];
  const formas = [{ id: 'forma-vieja' }];
  const chart = {
    _chartWidget: {
      model: () => ({ mainSeries: () => ({ symbolInfo: () => ({ pricescale }) }) }),
    },
    getAllShapes: () => formas.slice(),
    createShape: async (punto: Record<string, number>, opciones: Record<string, unknown>) => {
      creadas.push({ punto, opciones });
      formas.push({ id: 'forma-nueva' });
    },
  };
  return { chart, creadas };
}

/** Corre la misma expresión que se manda por CDP, con un `window` de mentira. */
async function ejecutarComoLaPagina(expresion: string, chart: unknown): Promise<never> {
  const ventana = { TradingViewApi: { _activeChartWidgetWV: { value: () => chart } } };
  return new Function('window', `return ${expresion};`)(ventana) as never;
}

function capturarExpresiones(tv: TradingViewDesktop): string[] {
  const expresiones: string[] = [];
  (tv as unknown as { evaluar: unknown }).evaluar = async (expresion: string) => {
    expresiones.push(expresion);
    return null;
  };
  return expresiones;
}

describe('los indicadores se leen y se eliminan contra el estado real', () => {
  it('estadoGrafico incluye indicadores visuales aunque no tengan valores numericos', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.estadoGrafico();

    const velas = [[1000, 10, 12, 9, 11]];
    const chart = {
      symbol: () => 'OANDA:XAUUSD',
      resolution: () => '15',
      chartType: () => 1,
      getAllStudies: () => [
        { id: 'sessions-1', name: 'Sessions' },
        { id: 'mbb-1', name: 'MBB' },
      ],
      _chartWidget: {
        model: () => ({
          model: () => ({
            dataSources: () => [{
              id: () => 'sessions-1',
              metaInfo: () => ({ description: 'Sessions' }),
              dataWindowView: () => ({ items: () => [] }),
            }],
          }),
          mainSeries: () => ({
            bars: () => ({
              firstIndex: () => 0,
              lastIndex: () => 0,
              valueAt: (i: number) => velas[i],
            }),
          }),
        }),
      },
    };

    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      studies: Array<{ id: string; name: string }>;
    };

    expect(resultado.studies).toEqual([
      { id: 'sessions-1', name: 'Sessions' },
      { id: 'mbb-1', name: 'MBB' },
    ]);
  });

  it('elimina Sessions por nombre en una sola operacion y confirma que desaparecio', async () => {
    vi.useFakeTimers();
    try {
      const tv = new TradingViewDesktop();
      const expresiones = capturarExpresiones(tv);
      await tv.eliminarIndicador(undefined, 'sesiones');

      const studies = [
        { id: 'sessions-1', name: 'Sessions' },
        { id: 'mbb-1', name: 'MBB' },
      ];
      const chart = {
        getAllStudies: () => studies.slice(),
        removeEntity: (id: string) => {
          const indice = studies.findIndex((study) => study.id === id);
          if (indice >= 0) studies.splice(indice, 1);
        },
      };

      const pendiente = ejecutarComoLaPagina(expresiones[0]!, chart) as Promise<{
        success: boolean;
        verificado: boolean;
        nombre: string;
        indicadores_restantes: Array<{ id: string; name: string }>;
      }>;
      await vi.advanceTimersByTimeAsync(300);
      const resultado = await pendiente;

      expect(resultado).toMatchObject({ success: true, verificado: true, nombre: 'Sessions' });
      expect(resultado.indicadores_restantes).toEqual([{ id: 'mbb-1', name: 'MBB' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no inventa exito cuando el indicador pedido no existe', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.eliminarIndicador(undefined, 'Sessions');

    const chart = {
      getAllStudies: () => [{ id: 'mbb-1', name: 'MBB' }],
      removeEntity: vi.fn(),
    };
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      success: boolean;
      disponibles: Array<{ id: string; name: string }>;
    };

    expect(resultado.success).toBe(false);
    expect(resultado.disponibles).toEqual([{ id: 'mbb-1', name: 'MBB' }]);
    expect(chart.removeEntity).not.toHaveBeenCalled();
  });
});

describe('el JS de las posiciones corre en la pagina', () => {
  it('long_position dibuja con los precios que le pasaron', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarLongPosition(4602.67, 4592, 4610, 'Long');

    const { chart, creadas } = graficoFalso(100);
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      success: boolean;
      stopLevel: number;
      profitLevel: number;
      entity_id: string;
    };

    expect(resultado.success).toBe(true);
    expect(creadas[0]!.punto['price']).toBe(4602.67);
    // pricescale 100: la distancia al stop y al objetivo van en ticks.
    expect(resultado.stopLevel).toBe(1067);
    expect(resultado.profitLevel).toBe(733);
    expect(resultado.entity_id).toBe('forma-nueva');
  });

  it('short_position mide el stop hacia arriba y el objetivo hacia abajo', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarShortPosition(4602.67, 4610, 4592, 'Short');

    const { chart } = graficoFalso(100);
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      stopLevel: number;
      profitLevel: number;
    };

    expect(resultado.stopLevel).toBe(733);
    expect(resultado.profitLevel).toBe(1067);
  });

  it('nunca deja el nivel en cero, aunque los precios esten pegados', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarLongPosition(4602.67, 4602.669, 4602.671, 'Long');

    const { chart } = graficoFalso(1);
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      stopLevel: number;
      profitLevel: number;
    };

    expect(resultado.stopLevel).toBe(1);
    expect(resultado.profitLevel).toBe(1);
  });
});

describe('el JS de tendencia, fibonacci y rectangulo corre en la pagina', () => {
  it('dibujarTendencia manda shape:"trend_line"', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarTendencia('ultimo_maximo', 'ultimo_minimo', 'Tendencia', 'rojo');

    const { chart } = graficoConVelas();
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as { shape: string };
    expect(resultado.shape).toBe('trend_line');
  });

  it('dibujarFibonacci manda shape:"fib_retracement"', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarFibonacci('ultimo_maximo', 'ultimo_minimo', 'Fib');

    const { chart } = graficoConVelas();
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as { shape: string };
    expect(resultado.shape).toBe('fib_retracement');
  });

  it('dibujarRectangulo manda shape:"rectangle" con los dos puntos reales resueltos', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarRectangulo('ultimo_maximo', 'ultimo_minimo', 'Zona');

    const { chart, creadas } = graficoConVelas();
    const resultado = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as unknown as {
      success: boolean;
      shape: string;
      desde: { time: number; price: number };
      hasta: { time: number; price: number };
    };

    expect(resultado.success).toBe(true);
    expect(resultado.shape).toBe('rectangle');
    // ultimo_maximo: el high mas alto entre las 3 velas es 15 (vela en time=1060).
    expect(resultado.desde).toEqual({ time: 1060, price: 15 });
    // ultimo_minimo: el low mas bajo es 9 (vela en time=1000).
    expect(resultado.hasta).toEqual({ time: 1000, price: 9 });
    expect(creadas[0]!.opciones['shape']).toBe('rectangle');
  });
});

function servicioCon(desktop: Record<string, unknown>) {
  const mcp = { estaConfigurado: vi.fn(() => true), llamarHerramienta: vi.fn() };
  const memoria = { guardar: vi.fn(), buscar: vi.fn() };
  return new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);
}

describe('ratio riesgo/beneficio calcula el take profit solo', () => {
  it('un long con ratio 2 pone el tp al doble de distancia que el stop', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn(async () => ({ success: true })) };
    const servicio = servicioCon(desktop);

    await servicio.dibujarLongPosition({ entrada: 100, sl: 90, ratio: 2 });

    // Distancia al stop: 10. Con ratio 2, el tp queda 20 arriba de la entrada.
    expect(desktop.dibujarLongPosition).toHaveBeenCalledWith(100, 90, 120, 'Long');
  });

  it('un short con ratio 3 pone el tp al triple de distancia que el stop', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarShortPosition: vi.fn(async () => ({ success: true })) };
    const servicio = servicioCon(desktop);

    await servicio.dibujarShortPosition({ entrada: 100, sl: 110, ratio: 3 });

    // Distancia al stop: 10. Con ratio 3, el tp queda 30 abajo de la entrada.
    expect(desktop.dibujarShortPosition).toHaveBeenCalledWith(100, 110, 70, 'Short');
  });

  it('un tp explicito no se pisa aunque venga un ratio', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn(async () => ({ success: true })) };
    const servicio = servicioCon(desktop);

    await servicio.dibujarLongPosition({ entrada: 100, sl: 90, tp: 130, ratio: 2 });

    expect(desktop.dibujarLongPosition).toHaveBeenCalledWith(100, 90, 130, 'Long');
  });

  it('sin tp ni ratio se rechaza con un mensaje claro', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn() };
    const servicio = servicioCon(desktop);

    await expect(servicio.dibujarLongPosition({ entrada: 100, sl: 90 })).rejects.toThrow(/ratio/i);
    expect(desktop.dibujarLongPosition).not.toHaveBeenCalled();
  });

  it('un ratio absurdamente alto se rechaza antes de calcular nada', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn() };
    const servicio = servicioCon(desktop);

    await expect(servicio.dibujarLongPosition({ entrada: 100, sl: 90, ratio: 500 })).rejects.toThrow(/demasiado alto/i);
    expect(desktop.dibujarLongPosition).not.toHaveBeenCalled();
  });
});

describe('una posicion al reves se rechaza antes de dibujarse', () => {
  it('un long con el stop arriba no llega a TradingView', async () => {
    // El caso real: propuso "compra" con entrada 53180, sl 53532 y tp 53000.
    // Como el dibujo usa Math.abs(), sin este control salia un cuadro prolijo
    // con el stop del lado equivocado.
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn() };
    const servicio = servicioCon(desktop);

    await expect(
      servicio.dibujarLongPosition({ entrada: 53180, sl: 53532, tp: 53000 }),
    ).rejects.toThrow(/sl < entrada < tp/);
    expect(desktop.dibujarLongPosition).not.toHaveBeenCalled();
  });

  it('el mensaje del rechazo le dice al modelo cual es la herramienta correcta', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarLongPosition: vi.fn() };
    const servicio = servicioCon(desktop);

    await expect(
      servicio.dibujarLongPosition({ entrada: 53180, sl: 53532, tp: 53000 }),
    ).rejects.toThrow(/trader_dibujar_short_position/);
  });

  it('un short con el objetivo arriba tampoco pasa', async () => {
    const desktop = { disponible: vi.fn(async () => true), dibujarShortPosition: vi.fn() };
    const servicio = servicioCon(desktop);

    await expect(
      servicio.dibujarShortPosition({ entrada: 4602, sl: 4592, tp: 4610 }),
    ).rejects.toThrow(/tp < entrada < sl/);
    expect(desktop.dibujarShortPosition).not.toHaveBeenCalled();
  });

  it('la posicion bien orientada si llega', async () => {
    const desktop = {
      disponible: vi.fn(async () => true),
      dibujarLongPosition: vi.fn(async () => ({ success: true })),
    };
    const servicio = servicioCon(desktop);

    await expect(
      servicio.dibujarLongPosition({ entrada: 4602.67, sl: 4592, tp: 4610 }),
    ).resolves.toEqual({ success: true });
    expect(desktop.dibujarLongPosition).toHaveBeenCalledWith(4602.67, 4592, 4610, 'Long');
  });
});


describe('Nuevas capacidades de dibujos', () => {
  it('dibujarLineaVertical funciona', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarLineaVertical('ultimo_maximo', 'Vertical', 'rojo');
    const { chart, creadas } = graficoConVelas();
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
    expect(res.shape).toBe('vertical_line');
  });

  it('dibujarTexto funciona', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarTexto('ultimo_minimo', 'Un texto', 'verde');
    const { chart, creadas } = graficoConVelas();
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
    expect(res.shape).toBe('text');
  });

  it('listarDibujos funciona', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.listarDibujos();
    const { chart, creadas } = graficoConVelas();
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
    expect(Array.isArray(res.dibujos)).toBe(true);
  });

  it('obtenerPropiedadesDibujo funciona', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.obtenerPropiedadesDibujo('test-id');
    const { chart, creadas } = graficoConVelas();
    chart.getAllShapes = () => [{ id: 'test-id', name: 'trend_line', properties: { state: () => ({ color: 'red' }) } }] as any;
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
    expect(res.id).toBe('test-id');
  });

  it('eliminarDibujo verifica que desaparezca', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.eliminarDibujo('test-id');
    const { chart, creadas } = graficoConVelas();
    let shapes = [{ id: 'test-id', name: 'trend_line' }];
    chart.getAllShapes = () => shapes as any;
    chart.removeShape = (id) => { shapes = []; };
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
  });
  
  it('eliminarTodosLosDibujos con proteccion', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.eliminarTodosLosDibujos();
    const { chart, creadas } = graficoConVelas();
    let shapes = [{ id: 'test-id', name: 'trend_line' }, { id: 'fib-id', name: 'fib_retracement' }];
    chart.getAllShapes = () => shapes as any;
    chart.removeShape = (id) => { shapes = shapes.filter(s => s.id !== id); };
    const res = await ejecutarComoLaPagina(expresiones[0]!, chart) as any;
    expect(res.success).toBe(true);
    expect(res.eliminados).toBe(1);
  });
});

/**
 * El bug que hizo que el asistente diga "Listo. Marqué" con el gráfico vacío.
 *
 * Cuatro herramientas devolvían `success: true` pegado, sin mirar si la forma
 * llegó a crearse. Si `createShape` no agregaba nada, la herramienta igual
 * contestaba éxito, el modelo leía éxito y le decía al usuario que estaba
 * marcado. El usuario veía el gráfico vacío y no había ninguna respuesta
 * honesta que darle: el error ni siquiera llegaba al proceso de Electron.
 *
 * `dibujarLineaVertical` y `dibujarTexto` sí lo hacen bien
 * (`success: Boolean(nuevo)`); estos tests dejan escrita la misma regla para
 * las otras cuatro, para que no vuelva a haber una que mienta.
 */
describe('Ninguna herramienta de dibujo miente sobre el éxito', () => {
  /** Recibe el `createShape` pero no agrega nada: es la falla silenciosa real. */
  function graficoQueNoDibuja() {
    const velas = [
      [1000, 10, 12, 9, 11],
      [1060, 11, 15, 10, 14],
      [1120, 14, 14.5, 13, 13.5],
    ];
    const formas = [{ id: 'forma-vieja' }];
    return {
      _chartWidget: {
        model: () => ({
          mainSeries: () => ({
            symbolInfo: () => ({ pricescale: 100 }),
            bars: () => ({
              lastIndex: () => velas.length - 1,
              firstIndex: () => 0,
              valueAt: (i: number) => velas[i],
            }),
          }),
        }),
      },
      getAllShapes: () => formas.slice(),
      createShape: async () => {},
      createMultipointShape: async () => {},
    };
  }

  it('dibujarNivel devuelve success:false si la forma no apareció', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarNivel(50900, 'Soporte', 'rojo');
    const res = (await ejecutarComoLaPagina(expresiones[0]!, graficoQueNoDibuja())) as any;
    expect(res.success).toBe(false);
    expect(res.entity_id).toBeNull();
  });

  it('dibujarTendencia devuelve success:false si la forma no apareció', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarTendencia('ultimo_minimo', 'precio_actual', 'Tendencia', 'verde');
    const res = (await ejecutarComoLaPagina(expresiones[0]!, graficoQueNoDibuja())) as any;
    expect(res.success).toBe(false);
    expect(res.entity_id).toBeNull();
  });

  it('dibujarLongPosition devuelve success:false si la forma no apareció', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarLongPosition(120, 115, 130, 'Long');
    const res = (await ejecutarComoLaPagina(expresiones[0]!, graficoQueNoDibuja())) as any;
    expect(res.success).toBe(false);
    expect(res.entity_id).toBeNull();
  });

  it('dibujarShortPosition devuelve success:false si la forma no apareció', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarShortPosition(120, 125, 110, 'Short');
    const res = (await ejecutarComoLaPagina(expresiones[0]!, graficoQueNoDibuja())) as any;
    expect(res.success).toBe(false);
    expect(res.entity_id).toBeNull();
  });

  it('y cuando la forma sí aparece, sigue devolviendo éxito con su id', async () => {
    const tv = new TradingViewDesktop();
    const expresiones = capturarExpresiones(tv);
    await tv.dibujarNivel(50900, 'Soporte', 'rojo');
    const { chart } = graficoFalso();
    const res = (await ejecutarComoLaPagina(expresiones[0]!, chart)) as any;
    expect(res.success).toBe(true);
    expect(res.entity_id).toBe('forma-nueva');
  });
});
