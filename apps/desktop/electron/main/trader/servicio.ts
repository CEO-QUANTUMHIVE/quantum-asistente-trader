import { dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { CATEGORIAS_MEMORIA, type CategoriaMemoria, type MemoriaTrader } from './memoria.js';
import type { ClienteMcpTrader } from './mcp.js';
import type { TradingViewDesktop } from './tradingview-desktop.js';
import type { Mt5Local } from './mt5-local.js';
import type { NavegadorQuantum } from '../navegador.js';

export type ModoTrading = 'paper' | 'real';
export const LADOS_ORDEN = ['compra', 'venta'] as const;
export const TIPOS_ORDEN = ['mercado', 'limite', 'stop'] as const;

interface OrdenPreparada {
  id: string;
  simbolo: string;
  lado: (typeof LADOS_ORDEN)[number];
  tipo: (typeof TIPOS_ORDEN)[number];
  cantidad: number;
  precio?: number;
  stopLoss?: number;
  takeProfit?: number;
  creadaEn: string;
}

function numeroPositivo(valor: unknown, nombre: string, obligatorio = true): number | undefined {
  if (valor === undefined || valor === null || valor === '') {
    if (obligatorio) throw new Error(`Falta ${nombre}.`);
    return undefined;
  }
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) throw new Error(`${nombre} debe ser positivo.`);
  return numero;
}

function simboloTradingView(valor: string): string {
  const normalizado = valor.trim().toUpperCase().replace(/\s+/g, '');
  const alias: Record<string, string> = {
    DOW: 'TVC:DJI',
    DOWJONES: 'TVC:DJI',
    DJI: 'TVC:DJI',
    US30: 'TVC:DJI',
  };
  return alias[normalizado] ?? normalizado;
}

export class ServicioTrader {
  private readonly ordenes = new Map<string, OrdenPreparada>();

  constructor(
    private readonly mcp: ClienteMcpTrader,
    private readonly memoria: MemoriaTrader,
    private readonly modo: ModoTrading = 'paper',
    private readonly tradingViewDesktop?: TradingViewDesktop,
    private readonly mt5Local?: Mt5Local,
    private readonly tradingViewWeb?: NavegadorQuantum,
  ) {}

  async estadoGrafico(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return tv.estadoGrafico();
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return this.tradingViewWeb.estadoTradingView();
    }
    if (!this.mcp.estaConfigurado()) throw new Error('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return this.mcp.llamarHerramienta('tradingview_get_chart_state', {});
  }

  async cambiarSimbolo(simbolo: string): Promise<unknown> {
    const normalizado = simboloTradingView(simbolo);
    if (!/^[A-Z0-9._:/!-]{1,40}$/.test(normalizado)) throw new Error('Símbolo inválido.');
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return tv.cambiarSimbolo(normalizado);
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return this.tradingViewWeb.cambiarSimboloTradingView(normalizado);
    }
    if (!this.mcp.estaConfigurado()) throw new Error('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return this.mcp.llamarHerramienta('chart_set_symbol', { symbol: normalizado });
  }

  async cambiarTemporalidad(temporalidad: string): Promise<unknown> {
    const normalizada = temporalidad.trim().toUpperCase();
    if (!/^(\d{1,4}|[DWM])$/.test(normalizada)) throw new Error('Temporalidad inválida.');
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return tv.cambiarTemporalidad(normalizada);
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return this.tradingViewWeb.cambiarTemporalidadTradingView(normalizada);
    }
    if (!this.mcp.estaConfigurado()) throw new Error('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return this.mcp.llamarHerramienta('chart_set_timeframe', { timeframe: normalizada });
  }

  /**
   * Sólo TradingView Desktop: no hay forma de leer otra temporalidad sin
   * cambiar la que el usuario tiene abierta, y eso significa manipular el
   * gráfico activo — algo que no tiene sentido pedirle a la copia Web
   * compartida ni al MCP externo.
   */
  async multiTemporalidad(temporalidades: unknown): Promise<unknown> {
    if (!Array.isArray(temporalidades) || temporalidades.length === 0) {
      throw new Error('Falta la lista de temporalidades a comparar.');
    }
    const normalizadas = temporalidades.slice(0, 5).map((t) => String(t).trim().toUpperCase());
    for (const t of normalizadas) {
      if (!/^(\d{1,4}|[DWM])$/.test(t)) throw new Error(`Temporalidad inválida: ${t}.`);
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new Error('Comparar temporalidades necesita TradingView Desktop conectado.');
    }
    return tv.estadoMultiTemporalidad(normalizadas);
  }

  /** Sólo TradingView Desktop: usa el diálogo real de Indicadores, no existe vía MCP ni Web. */
  async agregarIndicador(nombre: unknown): Promise<unknown> {
    const texto = String(nombre ?? '').trim();
    if (!texto) throw new Error('Falta el nombre del indicador.');
    if (texto.length > 60) throw new Error('Nombre de indicador demasiado largo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new Error('Agregar indicadores necesita TradingView Desktop conectado.');
    }
    return tv.agregarIndicador(texto);
  }

  /** Ajusta parámetros de un indicador ya agregado, por el entity_id que devolvió agregarIndicador. */
  async configurarIndicador(entityId: unknown, inputs: unknown): Promise<unknown> {
    const id = String(entityId ?? '').trim();
    if (!id) throw new Error('Falta el entity_id del indicador.');
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || Object.keys(inputs).length === 0) {
      throw new Error('Falta al menos un parámetro a ajustar.');
    }
    const normalizados: Record<string, number> = {};
    for (const [clave, valor] of Object.entries(inputs as Record<string, unknown>)) {
      const numero = Number(valor);
      if (!Number.isFinite(numero)) throw new Error(`El valor de "${clave}" debe ser numérico.`);
      normalizados[clave] = numero;
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new Error('Configurar indicadores necesita TradingView Desktop conectado.');
    }
    return tv.configurarIndicador(id, normalizados);
  }

  async dibujarNivel(args: Record<string, unknown>): Promise<unknown> {
    const precio = numeroPositivo(args['precio'], 'precio')!;
    const etiqueta = String(args['etiqueta'] ?? '').trim().slice(0, 120);
    const color = String(args['color'] ?? 'amarillo').trim().slice(0, 30);
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) {
      return tv.dibujarNivel(precio, etiqueta, color);
    }
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return this.tradingViewWeb.dibujarNivelTradingView(precio, etiqueta, color);
    }
    if (!this.mcp.estaConfigurado()) throw new Error('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return this.mcp.llamarHerramienta('tradingview_draw_level', {
      precio,
      etiqueta,
      color,
    });
  }

  async crearAlerta(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) {
      throw new Error('La alerta requiere confirmacion expresa del usuario.');
    }
    const condicion = String(args['condicion'] ?? '').trim().slice(0, 500);
    const mensaje = String(args['mensaje'] ?? '').trim().slice(0, 500);
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) {
      const encontrado = condicion.replace(',', '.').match(/\d+(?:\.\d+)?/);
      if (!encontrado) throw new Error('La condición debe incluir el precio de la alerta.');
      return tv.crearAlerta(condicion, Number(encontrado[0]), mensaje);
    }
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      const encontrado = condicion.replace(',', '.').match(/\d+(?:\.\d+)?/);
      if (!encontrado) throw new Error('La condicion debe incluir el precio de la alerta.');
      return this.tradingViewWeb.crearAlertaTradingView(condicion, Number(encontrado[0]), mensaje);
    }
    if (!this.mcp.estaConfigurado()) throw new Error('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return this.mcp.llamarHerramienta('tradingview_create_alert', {
      simbolo: String(args['simbolo'] ?? '').trim().toUpperCase(),
      condicion,
      mensaje,
    });
  }

  async estadoMt5(): Promise<unknown> {
    if (this.mt5Local && await this.mt5Local.disponible()) {
      return { source: 'mt5_local', ...(await this.mt5Local.estado()) };
    }
    return {
      source: 'mt5_local',
      conectado: false,
      cuentas: [],
      detalle: 'MT5 no esta conectado. Abrilo, inicia sesion y usa Conectar en el panel.',
    };
  }

  async prepararOrden(args: Record<string, unknown>): Promise<OrdenPreparada & { modo: ModoTrading; vistaPrevia: unknown }> {
    const simbolo = String(args['simbolo'] ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9._:/-]{1,30}$/.test(simbolo)) throw new Error('Simbolo invalido.');
    const lado = args['lado'];
    const tipo = args['tipo'];
    if (!LADOS_ORDEN.includes(lado as OrdenPreparada['lado'])) throw new Error('Lado de orden invalido.');
    if (!TIPOS_ORDEN.includes(tipo as OrdenPreparada['tipo'])) throw new Error('Tipo de orden invalido.');

    const orden: OrdenPreparada = {
      id: randomUUID(),
      simbolo,
      lado: lado as OrdenPreparada['lado'],
      tipo: tipo as OrdenPreparada['tipo'],
      cantidad: numeroPositivo(args['cantidad'], 'cantidad')!,
      precio: numeroPositivo(args['precio'], 'precio', false),
      stopLoss: numeroPositivo(args['stopLoss'], 'stopLoss', false),
      takeProfit: numeroPositivo(args['takeProfit'], 'takeProfit', false),
      creadaEn: new Date().toISOString(),
    };
    const pedido = { ...orden, modo: this.modo };
    const vistaPrevia = this.mt5Local && await this.mt5Local.disponible()
      ? await this.mt5Local.prepararOrden(pedido)
      : await this.mcp.llamarHerramienta('broker_preview_order', pedido);
    this.ordenes.set(orden.id, orden);
    return { ...orden, modo: this.modo, vistaPrevia };
  }

  async confirmarOrden(id: string): Promise<unknown> {
    const orden = this.ordenes.get(id);
    if (!orden) throw new Error('La orden preparada no existe o vencio.');
    if (this.modo === 'real') {
      throw new Error('Las operaciones con dinero real estan bloqueadas en esta beta.');
    }

    const detalle = [
      `Modo: PAPER`,
      `${orden.lado.toUpperCase()} ${orden.cantidad} ${orden.simbolo}`,
      `Tipo: ${orden.tipo}`,
      orden.precio ? `Precio: ${orden.precio}` : null,
      orden.stopLoss ? `Stop loss: ${orden.stopLoss}` : null,
      orden.takeProfit ? `Take profit: ${orden.takeProfit}` : null,
    ].filter(Boolean).join('\n');
    const confirmacion = await dialog.showMessageBox({
      type: 'warning',
      title: 'Confirmar operacion simulada',
      message: 'Quantum preparo esta operacion. Revisala antes de enviarla.',
      detail: detalle,
      buttons: ['Cancelar', 'Confirmar PAPER'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (confirmacion.response !== 1) return { estado: 'cancelada_por_usuario', id };

    const pedido = { ...orden, modo: 'paper', confirmacionUsuario: true };
    const resultado = this.mt5Local && await this.mt5Local.disponible()
      ? await this.mt5Local.enviarOrdenDemo(pedido)
      : await this.mcp.llamarHerramienta('broker_place_order', pedido);
    this.ordenes.delete(id);
    return resultado;
  }

  async recordar(args: Record<string, unknown>): Promise<unknown> {
    const categoria = args['categoria'];
    if (!CATEGORIAS_MEMORIA.includes(categoria as CategoriaMemoria)) {
      throw new Error('Categoria de memoria invalida.');
    }
    const contenido = String(args['contenido'] ?? '');
    const etiquetas = Array.isArray(args['etiquetas']) ? args['etiquetas'].map(String) : [];
    return this.memoria.guardar(categoria as CategoriaMemoria, contenido, etiquetas);
  }

  async consultarMemoria(args: Record<string, unknown>): Promise<unknown> {
    return this.memoria.buscar(String(args['consulta'] ?? ''), Number(args['limite'] ?? 12));
  }
}
