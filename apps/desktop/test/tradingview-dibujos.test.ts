import { describe, expect, it, vi } from 'vitest';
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

describe('una posicion al reves se rechaza antes de dibujarse', () => {
  function servicioCon(desktop: Record<string, unknown>) {
    const mcp = { estaConfigurado: vi.fn(() => true), llamarHerramienta: vi.fn() };
    const memoria = { guardar: vi.fn(), buscar: vi.fn() };
    return new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);
  }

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
