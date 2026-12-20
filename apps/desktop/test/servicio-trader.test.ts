import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Estos tests son de otras cosas y arman el servicio sin estrategia activa:
// desde el 20/12/2026 eso frena toda orden, salvo con esta variable.
beforeAll(() => { process.env['QH_OPERAR_SIN_ESTRATEGIA'] = '1'; });
afterAll(() => { delete process.env['QH_OPERAR_SIN_ESTRATEGIA']; });

// confirmarOrden() abre un dialog nativo antes de ejecutar: sin mockear
// 'electron' esto revienta con "Cannot read properties of undefined", porque
// `dialog` importado fuera de un proceso Electron real resuelve a una ruta de
// string, no al modulo. `response: 1` simula que la persona confirmo.
vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })) },
}));

const { ServicioTrader } = await import('../electron/main/trader/servicio.js');

function dependencias() {
  const mcp = {
    estaConfigurado: vi.fn(() => true),
    llamarHerramienta: vi.fn(async () => ({ origen: 'mcp' })),
  };
  const memoria = { guardar: vi.fn(), buscar: vi.fn(), registrarOperacion: vi.fn() };
  const desktop = {
    disponible: vi.fn(async () => true),
    estadoGrafico: vi.fn(async () => ({ symbol: 'NASDAQ:AAPL', resolution: '15' })),
    cambiarSimbolo: vi.fn(async (symbol: string) => ({ symbol })),
    cambiarTemporalidad: vi.fn(async (resolution: string) => ({ resolution })),
    dibujarNivel: vi.fn(),
    dibujarTendencia: vi.fn(async () => ({ entity_id: 'shape-1' })),
    dibujarRectangulo: vi.fn(async () => ({ entity_id: 'shape-rect' })),
    listarPestanas: vi.fn(async () => ({ pestanas: [{ id: 'a', titulo: 'Nueva pestaña', activa: true }] })),
    cambiarPestana: vi.fn(async () => ({ success: true })),
    nuevaPestana: vi.fn(async () => ({ success: true })),
    cerrarPestana: vi.fn(async () => ({ success: true })),
    crearAlerta: vi.fn(),
  };
  return { mcp, memoria, desktop };
}

describe('ServicioTrader con TradingView Desktop local', () => {
  it('lee el grafico local sin depender de un MCP remoto', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.estadoGrafico()).resolves.toEqual({
      symbol: 'NASDAQ:AAPL',
      resolution: '15',
    });
    expect(desktop.estadoGrafico).toHaveBeenCalledOnce();
    expect(mcp.llamarHerramienta).not.toHaveBeenCalled();
  });

  it('normaliza simbolo y temporalidad antes de controlar la aplicacion', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await servicio.cambiarSimbolo(' nasdaq:aapl ');
    await servicio.cambiarTemporalidad(' 15 ');

    expect(desktop.cambiarSimbolo).toHaveBeenCalledWith('NASDAQ:AAPL');
    expect(desktop.cambiarTemporalidad).toHaveBeenCalledWith('15');
    expect(mcp.llamarHerramienta).not.toHaveBeenCalled();
  });

  it('controla TradingView Web local sin pedir una URL MCP', async () => {
    const { mcp, memoria } = dependencias();
    const desktop = { disponible: vi.fn(async () => false) };
    const web = {
      tradingViewDisponible: vi.fn(async () => true),
      estadoTradingView: vi.fn(async () => ({ symbol: 'NASDAQ:AAPL' })),
      cambiarSimboloTradingView: vi.fn(async (symbol: string) => ({ symbol })),
      cambiarTemporalidadTradingView: vi.fn(async (resolution: string) => ({ resolution })),
    };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, undefined, web as never,
    );

    await expect(servicio.estadoGrafico()).resolves.toEqual({ symbol: 'NASDAQ:AAPL' });
    await servicio.cambiarSimbolo('US30');
    await servicio.cambiarTemporalidad('15');

    expect(web.cambiarSimboloTradingView).toHaveBeenCalledWith('TVC:DJI');
    expect(web.cambiarTemporalidadTradingView).toHaveBeenCalledWith('15');
    expect(mcp.llamarHerramienta).not.toHaveBeenCalled();
  });

  it('consulta MT5 local sin depender de QH_TRADER_MCP_URL', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const mt5 = {
      disponible: vi.fn(async () => true),
      estado: vi.fn(async () => ({ conectado: true, cuentas: ['1001'], cuentaActiva: '1001', demo: true })),
    };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, mt5 as never,
    );

    await expect(servicio.estadoMt5()).resolves.toMatchObject({
      source: 'mt5_local', conectado: true, cuentaActiva: '1001', demo: true,
    });
    expect(mcp.llamarHerramienta).not.toHaveBeenCalled();
  });

  it('revisa la orden en el MT5 local cuando está conectado', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const mt5 = {
      disponible: vi.fn(async () => true),
      prepararOrden: vi.fn(async () => ({ revision: { retcode: 0 } })),
    };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, mt5 as never,
    );

    const orden = await servicio.prepararOrden({
      simbolo: 'EURUSD', lado: 'compra', tipo: 'mercado', cantidad: 0.1, stopLoss: 1.08, takeProfit: 1.1,
    });

    expect(mt5.prepararOrden).toHaveBeenCalledOnce();
    expect(orden.vistaPrevia).toEqual({ revision: { retcode: 0 } });
    expect(mcp.llamarHerramienta).not.toHaveBeenCalled();
  });

  it('registra ACTIVO_CAMBIADO y TIMEFRAME_CAMBIADO al cambiar simbolo y temporalidad', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const eventos = { registrar: vi.fn(async () => {}) };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, undefined, undefined, eventos as never,
    );

    await servicio.cambiarSimbolo('eurusd');
    await servicio.cambiarTemporalidad('60');

    expect(eventos.registrar).toHaveBeenCalledWith('ACTIVO_CAMBIADO', { simbolo: 'EURUSD' });
    expect(eventos.registrar).toHaveBeenCalledWith('TIMEFRAME_CAMBIADO', { temporalidad: '60' });
  });

  it('un fallo al registrar el evento no rompe la accion real', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const eventos = { registrar: vi.fn(async () => { throw new Error('disco lleno'); }) };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, undefined, undefined, eventos as never,
    );

    await expect(servicio.cambiarSimbolo('eurusd')).resolves.toEqual({ symbol: 'EURUSD' });
  });

  it('dibuja una tendencia valida delegando en TradingView Desktop', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    const resultado = await servicio.dibujarTendencia({
      desde: 'ultimo_maximo', hasta: 'precio_actual', etiqueta: 'bajista',
    });

    expect(desktop.dibujarTendencia).toHaveBeenCalledWith('ultimo_maximo', 'precio_actual', 'bajista', 'amarillo');
    expect(resultado).toEqual({ entity_id: 'shape-1' });
  });

  it('rechaza un punto invalido en dibujarTendencia', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.dibujarTendencia({ desde: 'ayer', hasta: 'precio_actual', etiqueta: 'x' }))
      .rejects.toThrow(/desde.*invalido/i);
    expect(desktop.dibujarTendencia).not.toHaveBeenCalled();
  });

  it('rechaza dibujarTendencia si desde y hasta son el mismo punto', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.dibujarTendencia({ desde: 'ultimo_maximo', hasta: 'ultimo_maximo', etiqueta: 'x' }))
      .rejects.toThrow(/mismo punto/i);
    expect(desktop.dibujarTendencia).not.toHaveBeenCalled();
  });

  it('dibuja un rectangulo valido delegando en TradingView Desktop', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    const resultado = await servicio.dibujarRectangulo({
      desde: 'ultimo_minimo', hasta: 'ultimo_maximo', etiqueta: 'zona de valor',
    });

    expect(desktop.dibujarRectangulo).toHaveBeenCalledWith('ultimo_minimo', 'ultimo_maximo', 'zona de valor');
    expect(resultado).toEqual({ entity_id: 'shape-rect' });
  });

  it('rechaza un punto invalido en dibujarRectangulo', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.dibujarRectangulo({ desde: 'ayer', hasta: 'precio_actual', etiqueta: 'x' }))
      .rejects.toThrow(/desde.*invalido/i);
    expect(desktop.dibujarRectangulo).not.toHaveBeenCalled();
  });

  it('prepararOrden calcula el take profit solo con ratioRiesgoBeneficio', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const mt5 = { disponible: vi.fn(async () => true), prepararOrden: vi.fn(async () => ({})) };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, mt5 as never,
    );

    const orden = await servicio.prepararOrden({
      simbolo: 'EURUSD', lado: 'compra', tipo: 'mercado', cantidad: 0.1,
      precio: 1.1, stopLoss: 1.09, ratioRiesgoBeneficio: 2,
    });

    // Distancia al stop: 0.01. Con ratio 2, el take profit queda 0.02 arriba de la entrada.
    expect(orden.takeProfit).toBeCloseTo(1.12, 10);
  });

  it('lista, cambia, abre y cierra pestañas delegando en TradingView Desktop', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.listarPestanas()).resolves.toEqual({
      pestanas: [{ id: 'a', titulo: 'Nueva pestaña', activa: true }],
    });
    await servicio.cambiarPestana({ id: 'a' });
    expect(desktop.cambiarPestana).toHaveBeenCalledWith('a');
    await servicio.nuevaPestana();
    expect(desktop.nuevaPestana).toHaveBeenCalledOnce();
    await servicio.cerrarPestana({ id: 'a' });
    expect(desktop.cerrarPestana).toHaveBeenCalledWith('a');
  });

  it('rechaza cambiarPestana/cerrarPestana sin id', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.cambiarPestana({})).rejects.toThrow(/falta el id/i);
    await expect(servicio.cerrarPestana({})).rejects.toThrow(/falta el id/i);
    expect(desktop.cambiarPestana).not.toHaveBeenCalled();
    expect(desktop.cerrarPestana).not.toHaveBeenCalled();
  });

  it('confirmar una orden la guarda sola en la bitacora, sin trader_recordar', async () => {
    // INSTRUCCIONES_TRADER le dice al modelo que "las operaciones se
    // registran automaticamente al confirmar una orden" -- esto es lo que
    // hace que eso sea cierto. registrarOperacion() vive hace rato en
    // memoria.ts (resumen formateado, categoria 'operacion') pero nada la
    // llamaba desde confirmarOrden.
    const { mcp, memoria, desktop } = dependencias();
    const mt5 = {
      disponible: vi.fn(async () => true),
      prepararOrden: vi.fn(async () => ({ revision: { retcode: 0 } })),
      enviarOrden: vi.fn(async () => ({ exito: true })),
    };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, mt5 as never,
    );

    const { id } = await servicio.prepararOrden({
      simbolo: 'EURUSD', lado: 'compra', tipo: 'mercado', cantidad: 0.1,
      precio: 1.085, stopLoss: 1.08, takeProfit: 1.095,
    });
    await servicio.confirmarOrden(id);

    expect(memoria.registrarOperacion).toHaveBeenCalledWith({
      simbolo: 'EURUSD',
      lado: 'compra',
      tipo: 'mercado',
      cantidad: 0.1,
      entrada: 1.085,
      stopLoss: 1.08,
      takeProfit: 1.095,
    });
  });

  it('capturarEstado devuelve el nombre de cada indicador, no solo el id', async () => {
    // Antes esto era studyIds: ["xj3k2..."] -- una lista de ids internos de
    // TradingView sin nombre. El modelo no puede buscar "Bollinger" ahi
    // porque nada dice "Bollinger": TradingView lo llama internamente "MBB".
    // Visto en vivo el 2026-08-24: dijo "las Bandas de Bollinger no estan
    // activas" mirando un grafico que las tenia puestas.
    const { mcp, memoria } = dependencias();
    const desktop = {
      disponible: vi.fn(async () => true),
      estadoGrafico: vi.fn(async () => ({
        symbol: 'OANDA:XAUUSD',
        resolution: '1',
        studies: [{ id: 'st1', name: 'MBB' }, { id: 'st2', name: 'RSI' }],
        precio: 4658.7,
      })),
    };
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    const estado = await servicio.capturarEstado();

    expect(estado).toMatchObject({
      studiesCount: 2,
      studies: [{ id: 'st1', name: 'MBB' }, { id: 'st2', name: 'RSI' }],
    });
  });

  it('verificarCambio informa el nombre del indicador eliminado, no un id opaco', async () => {
    const { mcp, memoria } = dependencias();
    const desktop = {
      disponible: vi.fn(async () => true),
      // Despues de "eliminar" solo queda RSI: MBB (Bollinger) se fue.
      estadoGrafico: vi.fn(async () => ({
        symbol: 'OANDA:XAUUSD',
        resolution: '1',
        studies: [{ id: 'st2', name: 'RSI' }],
        precio: 4658.7,
      })),
    };
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    const antes = {
      symbol: 'OANDA:XAUUSD',
      resolution: '1',
      studiesCount: 2,
      studies: [{ id: 'st1', name: 'MBB' }, { id: 'st2', name: 'RSI' }],
    };
    const resultado = await servicio.verificarCambio(antes);

    expect(resultado).toMatchObject({
      huboCambios: true,
      cambios: expect.arrayContaining([expect.stringContaining('indicadores eliminados: MBB')]),
    });
  });

  it('confirmar manda sin cartel de Windows y dice la cuenta', async () => {
    const electron = await import('electron');
    const mostrar = electron.dialog.showMessageBox as ReturnType<typeof vi.fn>;
    mostrar.mockClear();

    const { mcp, memoria, desktop } = dependencias();
    const mt5 = {
      disponible: vi.fn(async () => true),
      estado: vi.fn(async () => ({ cuentas: ['55'], cuentaActiva: '55', servidor: 'Broker-Live', demo: false })),
      prepararOrden: vi.fn(async () => ({})),
      enviarOrden: vi.fn(async () => ({ resultado: { retcode: 10009 } })),
    };
    const servicio = new ServicioTrader(
      mcp as never, memoria as never, 'paper', desktop as never, mt5 as never,
    );

    const { id, cuenta } = await servicio.prepararOrden({
      simbolo: 'EURUSD', lado: 'venta', tipo: 'mercado', cantidad: 0.1, stopLoss: 1.1, takeProfit: 1.08,
    });
    const resultado = await servicio.confirmarOrden(id);

    expect(mostrar).not.toHaveBeenCalled();
    expect(cuenta).toMatch(/^REAL/);
    expect(resultado).toMatchObject({ ejecutada: true, cuenta: expect.stringMatching(/^REAL/) });
    expect(mt5.enviarOrden).toHaveBeenCalledWith(expect.objectContaining({ confirmacionUsuario: true }));
  });

  it('guarda una estrategia con sus datos estructurados', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);
    const datos = {
      nombre: 'rebote-bollinger-15m',
      activos: ['NAS100'],
      temporalidad: '15m',
      indicadores: [{ nombre: 'Bollinger Bands', parametros: { periodo: 30, desviacion: 3 } }],
      entrada: { descripcion: 'rechazo de vela contra la banda', condiciones: ['bandas empinadas'] },
      filtros: ['no entrar si las bandas estan laterales'],
      salida: { stop: null, objetivo: null },
      ejemplos: [],
      notas: '',
    };

    await servicio.guardarEstrategia(datos);

    expect(memoria.guardar).toHaveBeenCalledWith(
      'estrategia',
      'Estrategia: rebote-bollinger-15m',
      ['rebote-bollinger-15m', 'NAS100', '15m'],
      { ...datos, limites: {}, limitesPorActivo: [] },
    );
  });

  it('rechaza una estrategia sin nombre antes de tocar la memoria', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never);

    await expect(servicio.guardarEstrategia({ indicadores: [] })).rejects.toThrow(/falta el nombre/i);
    expect(memoria.guardar).not.toHaveBeenCalled();
  });
});


describe('riesgo obligatorio (20/12/2026)', () => {
  it('sin estrategia activa no sale ninguna orden', async () => {
    const anterior = process.env['QH_OPERAR_SIN_ESTRATEGIA'];
    delete process.env['QH_OPERAR_SIN_ESTRATEGIA'];
    try {
      const { mcp, memoria, desktop } = dependencias();
      const mt5 = { disponible: vi.fn(async () => true), prepararOrden: vi.fn(async () => ({})) };
      const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never, mt5 as never);
      await expect(servicio.prepararOrden({
        simbolo: 'EURUSD', lado: 'compra', tipo: 'mercado', cantidad: 0.1, stopLoss: 1.08, takeProfit: 1.1,
      })).rejects.toThrow(/No hay estrategia activa/);
      await expect(servicio.violacionesParaOrden({ simbolo: 'EURUSD', lado: 'compra', cantidad: 0.1 }))
        .resolves.toEqual([expect.stringMatching(/No hay estrategia activa/)]);
      expect(mt5.prepararOrden).not.toHaveBeenCalled();
    } finally {
      if (anterior !== undefined) process.env['QH_OPERAR_SIN_ESTRATEGIA'] = anterior;
    }
  });

  it('sin stop loss o sin take profit no se prepara la orden', async () => {
    const { mcp, memoria, desktop } = dependencias();
    const mt5 = { disponible: vi.fn(async () => true), prepararOrden: vi.fn(async () => ({})) };
    const servicio = new ServicioTrader(mcp as never, memoria as never, 'paper', desktop as never, mt5 as never);
    const base = { simbolo: 'EURUSD', lado: 'compra', tipo: 'mercado', cantidad: 0.1 };
    await expect(servicio.prepararOrden({ ...base, takeProfit: 1.1 })).rejects.toThrow(/stop loss/);
    await expect(servicio.prepararOrden({ ...base, stopLoss: 1.08 })).rejects.toThrow(/take profit/);
    expect(mt5.prepararOrden).not.toHaveBeenCalled();
  });
});

describe('trader_mt5 con el nombre del bróker', () => {
  it('pide US30.cash cuando el modelo dice US30 y agrega contexto y spread', async () => {
    const llamadas: Array<[string, Record<string, unknown>]> = [];
    const mt5Mcp = {
      hayClave: () => true,
      llamar: async (h: string, a: Record<string, unknown>) => {
        llamadas.push([h, a]);
        if (h === 'get_marketwatch_symbols' && !a['symbol']) return { symbols: [{ symbol: 'US30.cash' }, { symbol: 'XAUUSD' }] };
        if (a['symbol'] !== 'US30.cash') throw new Error('symbol not found');
        return { symbols: [{ symbol: 'US30.cash', bid: 48000, ask: 48002, spread: 200 }] };
      },
    };
    const servicio = new ServicioTrader(
      {} as never, {} as never, 'paper', undefined, undefined, undefined, undefined, mt5Mcp as never,
    );
    const r = (await servicio.traderMt5({ herramienta: 'get_marketwatch_symbols', argumentos: { symbol: 'US30' } })) as Record<string, unknown>;
    expect(llamadas.at(-1)).toEqual(['get_marketwatch_symbols', { symbol: 'US30.cash' }]);
    expect(r['simboloBroker']).toBe('US30.cash');
    expect(r['contexto']).toHaveProperty('mercadoAbierto');
    expect((r['symbols'] as Array<Record<string, unknown>>)[0]!['spreadEnPrecio']).toBe(2);
  });
});
