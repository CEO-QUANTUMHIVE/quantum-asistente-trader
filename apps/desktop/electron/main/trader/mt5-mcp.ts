import { ClienteMcpTrader } from './mcp.js';
import type { ClaveMt5 } from './clave-mt5.js';

/**
 * Las únicas herramientas del servidor MCP de MetaTrader 5 que esta app está
 * autorizada a tocar.
 *
 * No es una lista de "las que están bonitas": es la traba. Todo lo que lee y
 * escribe archivos (`write_file`, `read_file`, `replace_text_in_file`,
 * `delete_folder`), lo que busca en disco (`search_regex`), lo que manda
 * peticiones por nosotros (`send_web_request`) y el tester de estrategias
 * quedan FUERA, y también queda fuera `shell` — que de todos modos no existe
 * porque el terminal corre con `PermissionsShell=0`.
 *
 * La lista se chequea en `llamar()`, contra el código. No en la UI ni en el
 * prompt, que el modelo puede convencernos de que "es una excepción".
 */
export const HERRAMIENTAS_MT5_PERMITIDAS = [
  // Cuenta y estado
  'get_trading_account_info',
  'get_trading_open_positions',
  'get_trading_history_positions',
  'get_trading_history_orders',
  // Precios: la cura para que el asistente deje de inventar cotizaciones
  'get_chart_ticks_history',
  'get_chart_history',
  'get_marketwatch_symbols',
  'get_time_information',
  // Gráfico e indicadores
  'chart_open',
  'chart_close',
  'chart_add_indicator',
  'chart_remove_indicator',
  'chart_get_indicator_state',
  'list_open_charts',
  'list_available_indicators',
  'chart_apply_template',
  'get_indicator_parameters',
  // Símbolos y datos del bróker (lectura). Agregar a Observación del
  // mercado sólo cambia la lista visible, no opera.
  'marketdata_symbol_search',
  'marketdata_symbol_get',
  'marketdata_symbol_history',
  'add_marketwatch_symbol',
  // Calendario económico
  'economic_calendar_list_events_by_currency',
  'economic_calendar_list_values',
  'economic_calendar_list_countries',
  'economic_calendar_list_events_by_country',
  'economic_calendar_get_value_by_id',
  'economic_calendar_list_values_last',
  // Diarios del terminal, de los EAs y del probador: para ver por qué algo falló.
  'get_terminal_journal',
  'get_expert_journal',
  'get_tester_journal',
  // EAs: sólo leer cuáles hay y sus parámetros. Ponerlos en un gráfico
  // (`chart_add_expert`) queda fuera: eso pasa por `trader_operar_ea`, que
  // los mide contra la estrategia activa.
  'list_available_expert_advisors',
  'get_expert_advisor_parameters',
  'get_workspace_info',
  // Órdenes: NINGUNA. `trader_mt5` es la herramienta de lectura y el modelo
  // puede pedirle cualquier nombre de esta lista, así que `trade_send_*`
  // acá abría órdenes sin pasar por `trader_confirmar_orden` (19/12/2026).
  // Abrir, cerrar y mover SL/TP van por el puente, desde `servicio.ts`.
] as const;

const PERMITIDAS = new Set<string>(HERRAMIENTAS_MT5_PERMITIDAS);

/** Espera entre intentos fallidos contra el terminal, para no martillar el 22346. */
const VENTANA_REINTENTO_MS = 5000;

/** Lo que el servidor MCP devuelve en `tools/call`: el dato adentro de `content[]`. */
type ResultadoMcp = {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
};

function desenvolver(bruto: unknown, herramienta: string): unknown {
  const resultado = (bruto ?? {}) as ResultadoMcp;
  if (Array.isArray(resultado.content)) {
    const textos = resultado.content
      .map((parte) => (parte?.type === 'text' && typeof parte.text === 'string' ? parte.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    if (resultado.isError) throw new Error(textos || `MetaTrader 5 rechazó ${herramienta}.`);
    if (!textos) return resultado;
    // El dato viene serializado como texto dentro de content; lo adelgatamos a
    // objeto para que el modelo no tenga que leer el cascarón MCP.
    try {
      return JSON.parse(textos);
    } catch {
      return textos;
    }
  }
  if (resultado.isError) throw new Error(`MetaTrader 5 rechazó ${herramienta}.`);
  return bruto;
}

/**
 * Habla con el servidor MCP que MetaTrader 5 levanta en 127.0.0.1:22346.
 *
 * Diferencias contra el puente Python, que siguen vigentes:
 * - **No arranca MT5**: si el terminal está cerrado, no hay 22346 y no hay nada
 *   que hacer. El arranque es del puente (`Mt5Local`), y recién después de que
 *   MT5 esté corriendo tiene sentido mirar por acá.
 * - **No prepara órdenes**: no tiene `order_check`, que es la única forma de
 *   validar contra el bróker antes de mandar. Preparar queda en el puente.
 *
 * Por eso `servicio.ts` enruta: MCP si responde, puente si no.
 */
export class Mt5Mcp {
  private cliente: ClienteMcpTrader | null = null;
  private claveUsada: string | null = null;
  /** Último intento fallido. Con ventana, no bandera: si no, queda pegado en false. */
  private ultimoFallo = 0;

  constructor(
    private readonly clave: ClaveMt5,
    private readonly url = 'http://127.0.0.1:22346/mcp',
    private readonly opciones: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
  ) {}

  /** true si el usuario pareó una clave. No toca la red. */
  hayClave(): boolean {
    return this.clave.leer() !== null;
  }

  /**
   * Handshake real contra el terminal. Nunca tira: devuelve false y vuelve a
   * probar pasada la ventana, para que un MT5 que se abrió tarde se corte solo
   * sin que nadie tenga que reiniciar la app.
   */
  async disponible(): Promise<boolean> {
    if (!this.hayClave()) return false;
    if (Date.now() - this.ultimoFallo < VENTANA_REINTENTO_MS) return false;
    try {
      await this.obtenerCliente().llamarHerramienta('get_trading_account_info', {});
      return true;
    } catch {
      // Puede ser clave vencida, terminal recién abierto o MT5 cerrado: en los
      // tres casos lo honesto es seguir usando el puente, no poner un cartel rojo.
      this.ultimoFallo = Date.now();
      return false;
    }
  }

  /** El usuario rotó la clave en MT5, la volvió a pegar o apretó Conectar. */
  reintentar(): void {
    this.ultimoFallo = 0;
    this.claveUsada = null;
    this.cliente = null;
  }

  /**
   * Llama una herramienta de la whitelist y devuelve el dato ya desenvuelto.
   * Si no está en la lista, ni siquiera sale de este proceso.
   */
  async llamar(herramienta: string, argumentos: Record<string, unknown> = {}): Promise<unknown> {
    if (!PERMITIDAS.has(herramienta)) {
      throw new Error(
        `MetaTrader 5 no expone "${herramienta}" para esta app. ` +
          `Herramientas disponibles: ${HERRAMIENTAS_MT5_PERMITIDAS.join(', ')}.`,
      );
    }
    const resultado = await this.obtenerCliente().llamarHerramienta(herramienta, argumentos);
    return desenvolver(resultado, herramienta);
  }

  private obtenerCliente(): ClienteMcpTrader {
    const token = this.clave.leer();
    if (!token) throw new Error('MetaTrader 5 no tiene una clave guardada todavía.');
    if (!this.cliente || this.claveUsada !== token) {
      this.cliente = new ClienteMcpTrader({
        url: this.url,
        token,
        fetchImpl: this.opciones.fetchImpl,
        timeoutMs: this.opciones.timeoutMs ?? 8000,
      });
      this.claveUsada = token;
    }
    return this.cliente;
  }
}
