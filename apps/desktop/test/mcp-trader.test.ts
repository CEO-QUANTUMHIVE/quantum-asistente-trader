import { describe, expect, it, vi } from 'vitest';
import { ClienteMcpTrader } from '../electron/main/trader/mcp.js';

describe('cliente MCP Trader', () => {
  it('negocia sesion y llama una herramienta por Streamable HTTP', async () => {
    const metodos: string[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const cuerpo = JSON.parse(String(init?.body)) as { id?: number; method: string };
      metodos.push(cuerpo.method);
      if (cuerpo.method === 'notifications/initialized') {
        return new Response(null, { status: 202, headers: { 'mcp-session-id': 'sesion-1' } });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: cuerpo.id,
          result: cuerpo.method === 'initialize' ? { protocolVersion: '2025-11-25' } : { content: [{ type: 'text', text: 'ok' }] },
        }),
        { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 'sesion-1' } },
      );
    });

    const cliente = new ClienteMcpTrader({ url: 'https://mcp.quantum.test/mcp', fetchImpl });
    await expect(cliente.llamarHerramienta('tradingview_get_chart_state', {})).resolves.toEqual({
      content: [{ type: 'text', text: 'ok' }],
    });
    expect(metodos).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
  });

  it('no intenta conectarse sin URL', async () => {
    const cliente = new ClienteMcpTrader({ url: '' });
    await expect(cliente.llamarHerramienta('x', {})).rejects.toThrow(/QH_TRADER_MCP_URL/);
  });

  it('explica que hacer cuando el servidor MCP no existe', async () => {
    const cliente = new ClienteMcpTrader({
      url: 'https://mcp.quantum.test/mcp',
      fetchImpl: vi.fn(async () => new Response('{"error":"Ruta inexistente."}', { status: 404 })),
    });

    await expect(cliente.llamarHerramienta('x', {})).rejects.toThrow(/Opciones/);
  });

  it('explica que hacer cuando MT5 esta cerrado', async () => {
    // Un MT5 cerrado no llega como 404 ni como 401: llega como "fetch failed"
    // del sistema, que sin traducir no le dice nada a quien lo lee.
    const cliente = new ClienteMcpTrader({
      url: 'https://mcp.quantum.test/mcp',
      fetchImpl: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    });

    await expect(cliente.llamarHerramienta('x', {})).rejects.toThrow(/Abrí MT5, iniciá sesión/);
  });

  it('sigue avisando cuando MetaTrader rechaza la clave', async () => {
    const cliente = new ClienteMcpTrader({
      url: 'https://mcp.quantum.test/mcp',
      fetchImpl: vi.fn(async () => new Response('', { status: 401 })),
    });

    await expect(cliente.llamarHerramienta('x', {})).rejects.toThrow(/Generá una nueva en Opciones/);
  });
});
