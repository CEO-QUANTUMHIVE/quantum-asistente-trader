import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaveMt5, type AlmacenCifrado } from '../electron/main/trader/clave-mt5.js';
import { HERRAMIENTAS_MT5_PERMITIDAS, Mt5Mcp } from '../electron/main/trader/mt5-mcp.js';

const almacen: AlmacenCifrado = {
  isEncryptionAvailable: () => true,
  encryptString: (texto) => Buffer.from(`ENC(${[...texto].reverse().join('')})`, 'utf8'),
  decryptString: (datos) => {
    const bruto = datos.toString('utf8');
    if (!bruto.startsWith('ENC(')) throw new Error('corrupto');
    return [...bruto.slice(4, -1)].reverse().join('');
  },
};

type Cuerpo = { id?: number; method: string; params?: Record<string, unknown> };
type Llamada = { url: string; cabeceras: Record<string, string>; cuerpo: Cuerpo };

function servidorFalso(responder: (cuerpo: Cuerpo) => unknown) {
  const llamadas: Llamada[] = [];
  const fetchImpl = (async (url: unknown, init: RequestInit = {}) => {
    const cuerpo = JSON.parse(String(init.body)) as Cuerpo;
    llamadas.push({
      url: String(url),
      cabeceras: (init.headers ?? {}) as Record<string, string>,
      cuerpo,
    });
    if (cuerpo.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: cuerpo.id, result: responder(cuerpo) }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'mcp-session-id': 'sesion-1' },
    });
  }) as typeof fetch;
  return { llamadas, fetchImpl };
}

describe('Mt5Mcp', () => {
  let carpeta: string;

  beforeEach(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'mt5-mcp-'));
  });

  afterEach(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  function crear(opts: { fetchImpl?: typeof fetch; conClave?: boolean } = {}) {
    const clave = new ClaveMt5(join(carpeta, 'clave.bin'), almacen);
    if (opts.conClave !== false) clave.guardar('clave-de-prueba');
    return new Mt5Mcp(clave, 'http://127.0.0.1:22346/mcp', { fetchImpl: opts.fetchImpl });
  }

  it('no deja salir una herramienta fuera de la whitelist', async () => {
    const { llamadas, fetchImpl } = servidorFalso(() => ({}));
    const mcp = crear({ fetchImpl });
    for (const prohibida of ['write_file', 'read_file', 'send_web_request', 'delete_folder', 'shell']) {
      await expect(mcp.llamar(prohibida, {})).rejects.toThrow(/no expone/);
    }
    // Ni un solo pedido salió hacia el terminal.
    expect(llamadas).toHaveLength(0);
  });

  it('la whitelist cubre lectura de cuenta, precios, grafico y calendario, y ni una de escritura', () => {
    expect(HERRAMIENTAS_MT5_PERMITIDAS).toContain('get_trading_account_info');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).toContain('get_trading_open_positions');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).toContain('get_chart_ticks_history');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).toContain('get_chart_history');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).toContain('economic_calendar_list_events_by_currency');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).not.toContain('send_web_request');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).not.toContain('write_file');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).not.toContain('read_file');
    expect(HERRAMIENTAS_MT5_PERMITIDAS).not.toContain('shell');
    // La herramienta de lectura no puede abrir, cerrar ni mover órdenes.
    for (const nombre of HERRAMIENTAS_MT5_PERMITIDAS) expect(nombre).not.toMatch(/^trade_/);
    // Los EAs se ponen por trader_operar_ea, que mide la estrategia; el probador, por los bots.
    expect(HERRAMIENTAS_MT5_PERMITIDAS).not.toContain('chart_add_expert');
    for (const nombre of HERRAMIENTAS_MT5_PERMITIDAS) expect(nombre).not.toMatch(/^tester_run/);
  });

  it('desenvuelve el contenido y devuelve el dato, no el cascarón MCP', async () => {
    const { fetchImpl } = servidorFalso(() => ({
      content: [{ type: 'text', text: '{"balance": 4571.64, "demo": true}' }],
    }));
    const mcp = crear({ fetchImpl });
    await expect(mcp.llamar('get_trading_account_info', {})).resolves.toEqual({
      balance: 4571.64,
      demo: true,
    });
  });

  it('convierte isError en excepción con el texto del servidor', async () => {
    const { fetchImpl } = servidorFalso(() => ({
      content: [{ type: 'text', text: 'Falta el parámetro symbol.' }],
      isError: true,
    }));
    const mcp = crear({ fetchImpl });
    await expect(mcp.llamar('get_chart_history', {})).rejects.toThrow(/Falta el parámetro symbol/);
  });

  it('ofrece una versión al initialize y recién después usa la del servidor', async () => {
    const { llamadas, fetchImpl } = servidorFalso(() => ({
      protocolVersion: '2025-06-18',
      content: [{ type: 'text', text: '{}' }],
    }));
    const mcp = crear({ fetchImpl });
    await mcp.llamar('get_time_information', {});

    const initialize = llamadas.find((l) => l.cuerpo.method === 'initialize');
    expect(initialize).toBeDefined();
    // La versión todavía no está negociada: la cabecera no puede viajar.
    expect(initialize!.cabeceras['MCP-Protocol-Version']).toBeUndefined();

    const posterior = llamadas.filter((l) => l.cuerpo.method !== 'initialize');
    expect(posterior.length).toBeGreaterThan(0);
    for (const llamada of posterior) expect(llamada.cabeceras['MCP-Protocol-Version']).toBe('2025-06-18');
  });

  it('sin clave no toca la red y devuelve false en vez de lanzar', async () => {
    const { llamadas, fetchImpl } = servidorFalso(() => ({}));
    const mcp = crear({ fetchImpl, conClave: false });
    expect(mcp.hayClave()).toBe(false);
    await expect(mcp.disponible()).resolves.toBe(false);
    expect(llamadas).toHaveLength(0);
  });

  it('si el terminal no responde, disponible() devuelve false y la llamada explica el motivo', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const mcp = crear({ fetchImpl });
    await expect(mcp.disponible()).resolves.toBe(false);
    await expect(mcp.llamar('get_trading_account_info', {})).rejects.toThrow(/ECONNREFUSED/);
    // Y se puede volver a probar sin reiniciar.
    mcp.reintentar();
    expect(mcp.hayClave()).toBe(true);
  });

  it('no martilla el terminal tras un fallo, pero reintenta con Conectar', async () => {
    let intentos = 0;
    const fetchImpl = (async () => {
      intentos += 1;
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const mcp = crear({ fetchImpl });

    await expect(mcp.disponible()).resolves.toBe(false);
    const trasElFallo = intentos;
    expect(trasElFallo).toBeGreaterThan(0);

    // Dentro de la ventana no vuelve a golpear el puerto.
    await expect(mcp.disponible()).resolves.toBe(false);
    expect(intentos).toBe(trasElFallo);

    // Un clic en Conectar limpia el recuerdo y vuelve a probar de cero.
    mcp.reintentar();
    await expect(mcp.disponible()).resolves.toBe(false);
    expect(intentos).toBeGreaterThan(trasElFallo);
  });

  it('marca el 401 con el mensaje del pareo, no con el código crudo', async () => {
    const fetchImpl = (async () => new Response('', { status: 401 })) as unknown as typeof fetch;
    const mcp = crear({ fetchImpl });
    await expect(mcp.llamar('get_trading_account_info', {})).rejects.toThrow(/rechazó la clave/);
  });
});
