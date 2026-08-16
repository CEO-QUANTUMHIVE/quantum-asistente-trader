export interface ConfiguracionMcpTrader {
  url: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

type RespuestaRpc = {
  id?: number;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

function leerRespuesta(texto: string, contentType: string): RespuestaRpc {
  if (contentType.includes('text/event-stream')) {
    const datos = texto
      .split(/\r?\n/)
      .filter((linea) => linea.startsWith('data:'))
      .map((linea) => linea.slice(5).trim())
      .filter((linea) => linea && linea !== '[DONE]');
    if (datos.length === 0) throw new Error('El servidor MCP no devolvio datos.');
    return JSON.parse(datos.at(-1)!) as RespuestaRpc;
  }
  return JSON.parse(texto) as RespuestaRpc;
}

export class ClienteMcpTrader {
  private readonly fetchImpl: typeof fetch;
  private sesionId: string | null = null;
  private inicializado = false;
  private secuencia = 0;

  constructor(private readonly config: ConfiguracionMcpTrader) {
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  estaConfigurado(): boolean {
    return Boolean(this.config.url.trim());
  }

  async llamarHerramienta(nombre: string, argumentos: Record<string, unknown>): Promise<unknown> {
    if (!this.estaConfigurado()) {
      throw new Error('Falta configurar QH_TRADER_MCP_URL.');
    }
    await this.inicializar();
    const respuesta = await this.enviar('tools/call', { name: nombre, arguments: argumentos });
    return respuesta;
  }

  private async inicializar(): Promise<void> {
    if (this.inicializado) return;
    await this.enviar('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'quantum-asistente-trader', version: '0.1.0' },
    });
    await this.enviar('notifications/initialized', {}, true);
    this.inicializado = true;
  }

  private async enviar(metodo: string, params: Record<string, unknown>, notificacion = false): Promise<unknown> {
    const id = notificacion ? undefined : ++this.secuencia;
    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2025-11-25',
    };
    if (this.config.token) headers.Authorization = `Bearer ${this.config.token}`;
    if (this.sesionId) headers['Mcp-Session-Id'] = this.sesionId;

    const respuesta = await this.fetchImpl(this.config.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method: metodo, params }),
    });
    if (!respuesta.ok) throw new Error(`MCP respondio ${respuesta.status}.`);
    this.sesionId = respuesta.headers.get('mcp-session-id') ?? this.sesionId;
    if (notificacion || respuesta.status === 202) return null;

    const rpc = leerRespuesta(await respuesta.text(), respuesta.headers.get('content-type') ?? '');
    if (rpc.error) throw new Error(rpc.error.message ?? `Error MCP ${rpc.error.code ?? ''}`.trim());
    return rpc.result;
  }
}
