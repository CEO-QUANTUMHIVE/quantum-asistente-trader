export interface ConfiguracionMcpTrader {
  url: string;
  token?: string;
  /**
   * Versión que el cliente ofrece en `initialize`. Cada servidor devuelve la
   * suya y a partir de ahí la pasamos a usar nosotros: verificado en vivo
   * contra MetaTrader 5, que ofrece 2025-11-25 y devuelve 2025-06-18.
   */
  protocolVersion?: string;
  /**
   * Corta la llamada si el servidor no contesta. Sin esto, un MT5 que se colgó
   * deja la app esperando para siempre y el usuario cree que se trabó.
   */
  timeoutMs?: number;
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
  private protocolo: string;

  constructor(private readonly config: ConfiguracionMcpTrader) {
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.protocolo = config.protocolVersion?.trim() || '2025-11-25';
  }

  /** La versión que terminó negociando el servidor, una vez inicializado. */
  versionDeProtocolo(): string {
    return this.protocolo;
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
    const resultado = (await this.enviar('initialize', {
      protocolVersion: this.protocolo,
      capabilities: {},
      clientInfo: { name: 'quantum-asistente-trader', version: '0.1.0' },
    })) as { protocolVersion?: unknown } | null;
    // El servidor manda: si nos devuelve su versión, la usamos de ahí en más.
    const ofrecida = typeof resultado?.protocolVersion === 'string' ? resultado.protocolVersion.trim() : '';
    if (ofrecida) this.protocolo = ofrecida;
    await this.enviar('notifications/initialized', {}, true);
    this.inicializado = true;
  }

  private async enviar(metodo: string, params: Record<string, unknown>, notificacion = false): Promise<unknown> {
    const id = notificacion ? undefined : ++this.secuencia;
    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    };
    // Durante `initialize` la versión todavía no está negociada: la mandamos
    // sólo en el body y omitimos la cabecera. De ahí en más va la del servidor.
    if (metodo !== 'initialize') headers['MCP-Protocol-Version'] = this.protocolo;
    if (this.config.token) headers.Authorization = `Bearer ${this.config.token}`;
    if (this.sesionId) headers['Mcp-Session-Id'] = this.sesionId;

    const cuerpo = JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method: metodo, params });
    const tiempo = this.config.timeoutMs;
    const control = tiempo ? new AbortController() : null;
    const reloj = control ? setTimeout(() => control.abort(), tiempo) : null;
    let respuesta: Response;
    try {
      respuesta = await this.fetchImpl(this.config.url, {
        method: 'POST',
        headers,
        body: cuerpo,
        ...(control ? { signal: control.signal } : {}),
      });
      if (!respuesta.ok) {
        if (respuesta.status === 401) {
          throw new Error('MetaTrader 5 rechazó la clave del MCP. Generá una nueva en Opciones → MCP y volvé a pegarla.');
        }
        if (respuesta.status === 404) {
          throw new Error(
            'MetaTrader 5 no tiene activo el servidor MCP. Abrí MT5 y en Opciones → MCP tocá Generar.',
          );
        }
        throw new Error(`MCP respondió ${respuesta.status}.`);
      }
      this.sesionId = respuesta.headers.get('mcp-session-id') ?? this.sesionId;
      if (notificacion || respuesta.status === 202) return null;
      const rpc = leerRespuesta(await respuesta.text(), respuesta.headers.get('content-type') ?? '');
      if (rpc.error) throw new Error(rpc.error.message ?? `Error MCP ${rpc.error.code ?? ''}`.trim());
      return rpc.result;
    } catch (error) {
      if (control?.signal.aborted) throw new Error('MetaTrader 5 no respondió a tiempo.');
      // MT5 cerrado o el MCP caído no llega como 404 ni como 401: llega como
      // "fetch failed" del sistema, que no le dice nada a quien lo lee.
      if (error instanceof TypeError) {
        throw new Error(
          'MetaTrader 5 no está abierto o el MCP no está activo. Abrí MT5, iniciá sesión y probá de nuevo.',
        );
      }
      throw error;
    } finally {
      if (reloj) clearTimeout(reloj);
    }
  }
}
