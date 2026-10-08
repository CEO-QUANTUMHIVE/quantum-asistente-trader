import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ClienteMcpTrader } from '../electron/main/trader/mcp.js';
import { ClaveMt5, type AlmacenCifrado } from '../electron/main/trader/clave-mt5.js';
import { Mt5Mcp } from '../electron/main/trader/mt5-mcp.js';

/**
 * Prueba contra el servidor MCP que MetaTrader 5 levanta de verdad, en vivo.
 *
 * Se saltea sin `MT5_MCP_TOKEN`: necesita el terminal abierto y una clave
 * pareada, así que en CI (y en cualquier máquina sin MT5) no corre. Se usa
 * poniendo la variable antes de llamar a vitest; la clave nunca se escribe en
 * el archivo ni queda en el repo.
 *
 *   $env:MT5_MCP_TOKEN = '<clave de MT5 -> Opciones -> MCP -> Copiar>'
 *   npx vitest run test/mt5-mcp-en-vivo.test.ts
 */
const token = process.env['MT5_MCP_TOKEN'] ?? '';
const URL_TERMINAL = 'http://127.0.0.1:22346/mcp';

const almacen: AlmacenCifrado = {
  isEncryptionAvailable: () => true,
  encryptString: (texto) => Buffer.from(`ENC(${[...texto].reverse().join('')})`, 'utf8'),
  decryptString: (datos) => {
    const bruto = datos.toString('utf8');
    if (!bruto.startsWith('ENC(')) throw new Error('corrupto');
    return [...bruto.slice(4, -1)].reverse().join('');
  },
};

const enVivo = token ? describe : describe.skip;
let carpeta: string;

afterAll(() => {
  if (carpeta) rmSync(carpeta, { recursive: true, force: true });
});

enVivo('MetaTrader 5 MCP en vivo', () => {
  function crearMtp(conClave = token): Mt5Mcp {
    carpeta ??= mkdtempSync(join(tmpdir(), 'mt5-vivo-'));
    const clave = new ClaveMt5(join(carpeta, 'clave.bin'), almacen);
    if (conClave) clave.guardar(conClave);
    return new Mt5Mcp(clave, URL_TERMINAL, { timeoutMs: 8000 });
  }

  it('el handshake adopta exactamente la versión de protocolo que devuelve el terminal', async () => {
    // Preguntamos al servidor, a mano, qué versión devuelve cuando el cliente
    // ofrece 2025-11-25 (la que trae ClienteMcpTrader por defecto). Después
    // comprobamos que el cliente termina en esa misma, no en la que ofreció.
    const crudo = await fetch(URL_TERMINAL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'prueba-de-negociacion', version: '1' },
        },
      }),
    });
    expect(crudo.ok).toBe(true);
    const texto = (await crudo.text()).trim();
    const cuerpo = texto.startsWith('{')
      ? JSON.parse(texto)
      : JSON.parse(texto.split(/\r?\n/).find((l) => l.startsWith('data:'))!.slice(5).trim());
    const delServidor = String(cuerpo.result.protocolVersion);
    expect(delServidor).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const cliente = new ClienteMcpTrader({ url: URL_TERMINAL, token, timeoutMs: 8000 });
    const cuenta = await cliente.llamarHerramienta('get_trading_account_info', {});
    expect(cuenta).toBeTruthy();
    expect(cliente.versionDeProtocolo()).toBe(delServidor);
    expect(JSON.stringify(cuenta)).toMatch(/balance|equity/i);
  });

  it('Mt5Mcp conecta y devuelve la cuenta real desenvuelta', async () => {
    const mcp = crearMtp();
    await expect(mcp.disponible()).resolves.toBe(true);
    const cuenta = (await mcp.llamar('get_trading_account_info', {})) as Record<string, unknown>;
    expect(typeof cuenta).toBe('object');
    expect(JSON.stringify(cuenta)).toMatch(/balance|equity/i);
    // Nada de cascarón MCP: el dato llegó adelgatado.
    expect(cuenta).not.toHaveProperty('content');
  });

  it('Mt5Mcp lee las posiciones abiertas', async () => {
    const mcp = crearMtp();
    const posiciones = await mcp.llamar('get_trading_open_positions', {});
    // La forma real del terminal es { positions: [...] }, no una lista suelta:
    // esto se confirmó contra el terminal en vivo, no contra la documentación.
    expect(typeof posiciones).toBe('object');
    const lista = Array.isArray(posiciones)
      ? posiciones
      : ((posiciones as Record<string, unknown>)['positions'] ?? null);
    expect(Array.isArray(lista)).toBe(true);
  });

  it('el precio en vivo sale por get_marketwatch_symbols con el filtro symbol', async () => {
    const mcp = crearMtp();
    // Sin el filtro symbol el servidor devuelve el catálogo y NO trae cotizaciones;
    // con el sí, trae bid y ask. Es la receta que le queda al asistente.
    // Sin filtro trae toda la watchlist visible, con sus cotizaciones incluidas.
    const watchlist = (await mcp.llamar('get_marketwatch_symbols', {})) as { symbols?: Array<Record<string, unknown>> };
    expect(Array.isArray(watchlist.symbols)).toBe(true);
    expect(watchlist.symbols?.length).toBeGreaterThan(0);
    expect(typeof watchlist.symbols?.[0]?.['bid']).toBe('number');

    // Con el filtro exacto llega sólo ese símbolo, y ese es el que hay que usar
    // cuando se quiere UN precio: el sin-filtro responde un poco de todo.
    const conPrecio = (await mcp.llamar('get_marketwatch_symbols', { symbol: 'XAUUSD' })) as {
      symbols?: Array<Record<string, unknown>>;
    };
    const xau = conPrecio.symbols?.[0];
    expect(xau).toBeTruthy();
    expect(String(xau?.['symbol'])).toMatch(/xauusd/i);
    expect(typeof xau?.['bid']).toBe('number');
    expect(typeof xau?.['ask']).toBe('number');
    expect(Number(xau?.['ask'])).toBeGreaterThanOrEqual(Number(xau?.['bid']));
  });

  it('las velas salen por get_chart_history con rango ISO y periodo', async () => {
    const mcp = crearMtp();
    const ahora = new Date();
    const desde = new Date(ahora.getTime() - 6 * 60 * 60 * 1000);
    const velas = (await mcp.llamar('get_chart_history', {
      symbol: 'XAUUSD',
      period: 'M5',
      datetime_from: desde.toISOString(),
      datetime_to: ahora.toISOString(),
      limit: 3,
    })) as { ok?: boolean; history?: unknown[] };
    expect(velas.ok).toBe(true);
    expect(Array.isArray(velas.history)).toBe(true);
  });

  it('ninguna herramienta de escritura o de red cruza la whitelist, ni con la clave buena', async () => {
    const mcp = crearMtp();
    for (const prohibida of ['write_file', 'read_file', 'replace_text_in_file', 'delete_folder', 'send_web_request', 'shell']) {
      await expect(mcp.llamar(prohibida, {})).rejects.toThrow(/no expone/);
    }
  });

  it('una clave inventada explica el pareo, no devuelve un código crudo', async () => {
    const mcp = crearMtp('clave-inventada-que-no-sirve');
    await expect(mcp.llamar('get_trading_account_info', {})).rejects.toThrow(/rechazó la clave/);
  });
});
