import { faltanLimitesMinimos } from './riesgo-minimo.js';
import type { SupervisorRiesgo } from './supervisor-riesgo.js';
import { csvDeVelas, nombreDeArchivo, TEMPORALIDADES, tramos, velasDe } from './exportar-velas.js';
import { anotarSpread, contextoDeMercado, LECTURAS_DE_PRECIO, nombresDeLaLista, resolverSimbolo } from './lectura-mt5.js';
import { randomUUID } from 'node:crypto';
import { CATEGORIAS_MEMORIA, type CategoriaMemoria, type MemoriaTrader } from './memoria.js';
import type { ClienteMcpTrader } from './mcp.js';
import type { TradingViewDesktop } from './tradingview-desktop.js';
import type { Mt5Local } from './mt5-local.js';
import {
  configuracionDeEstrategia,
  evaluarLimites,
  normalizarLimites,
  type AlmacenLimites,
  type DatosCuenta,
  type Evaluacion,
  type LimitesEstrategia,
} from './limites-estrategia.js';
import type { Mt5Mcp } from './mt5-mcp.js';
import type { NavegadorQuantum } from '../navegador.js';
import { como, ErrorMt5, ErrorTradingView, ErrorValidacion } from '../errores-rpc.js';
import type { EventosTrader } from './eventos.js';
import type { BitacoraTrader } from './bitacora.js';
import { EMOCIONES, emocionDe, validarCheckin, validarEmocion, type EmocionRegistrada } from './psicotrading.js';
import { RegistroAnalisis, mensajeDeBloqueo } from './analisis-previo.js';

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
    if (obligatorio) throw new ErrorValidacion(`Falta ${nombre}.`);
    return undefined;
  }
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) throw new ErrorValidacion(`${nombre} debe ser positivo.`);
  return numero;
}

function idPosicion(valor: unknown): string {
  const texto = String(valor ?? '').trim();
  if (!/^[1-9]\d{0,19}$/.test(texto)) throw new ErrorValidacion('Falta el positionId (ticket) de la posicion.');
  return texto;
}

function resumenLimites(evaluacion: Evaluacion): Record<string, unknown> {
  return evaluacion.estrategia
    ? { estrategia: evaluacion.estrategia, cumple: evaluacion.permitida, medido: evaluacion.medido }
    : { estrategia: null, aviso: 'Sin estrategia activa: no se controlo ningun limite.' };
}

/** TRADE_RETCODE_DONE: el bróker ejecutó el pedido. Cualquier otro código, no. */
const RETCODE_HECHO = 10009;

export const SIN_ESTRATEGIA = '(ninguna activa)';
export const MOTIVO_SIN_ESTRATEGIA =
  'No hay estrategia activa: la persona tiene que elegir una de sus estrategias con limites de riesgo (riesgo por operacion o lote maximo, y perdida diaria). Sin estrategia no sale ninguna orden; no ofrezcas crear una para esquivar esto.';

function resumenEnvio(respuesta: unknown): { ejecutada: boolean; retcode: number | null; detalle: unknown } {
  const resultado = (respuesta as { resultado?: { retcode?: unknown; comment?: unknown } } | null)?.resultado;
  const retcode = typeof resultado?.retcode === 'number' ? resultado.retcode : null;
  return { ejecutada: retcode === RETCODE_HECHO, retcode, detalle: respuesta };
}

// TradingView documenta que la herramienta nativa long_position/short_position
// no acepta un ratio como input: le das los tres precios y ella te MUESTRA el
// ratio resultante, no al revés (verificado contra tradingview.com/support/
// solutions/43000517002-long-position). Por eso el take profit para "comprá
// con 1 a 2" se calcula acá, determinístico, en vez de dejarlo en manos de la
// aritmética del modelo.
const RATIO_RIESGO_BENEFICIO_MAXIMO = 50;

function calcularTakeProfitPorRatio(
  entrada: number,
  stopLoss: number,
  ratio: number,
  lado: 'long' | 'short',
): number {
  const distanciaStop = Math.abs(entrada - stopLoss);
  return lado === 'long' ? entrada + distanciaStop * ratio : entrada - distanciaStop * ratio;
}

/** `2026-10-08` según el calendario local de la máquina. */
/**
 * El rango pedido: `desde`/`hasta` explícitos, o los últimos `dias` (30 por
 * defecto, 365 como máximo). `dias` puede llegar como null desde Python:
 * `Number(null)` es 0, y con eso el rango se caería a 1 día.
 */
function rangoPedido(args: Record<string, unknown>): { desde: string; hasta: string } {
  const brutoDias = args['dias'];
  const pedidas =
    brutoDias === undefined || brutoDias === null || brutoDias === '' ? Number.NaN : Number(brutoDias);
  const dias = Number.isFinite(pedidas) ? Math.min(365, Math.max(1, Math.trunc(pedidas))) : 30;
  const hasta = String(args['hasta'] ?? '').trim() || fechaIso(new Date());
  const desde =
    String(args['desde'] ?? '').trim() || fechaIso(new Date(Date.now() - (dias - 1) * 86_400_000));
  return { desde, hasta };
}

function fechaIso(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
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
  /** Qué se analizó y para qué símbolo: candado de trader_dibujar_*_position. */
  private readonly analisisPrevio = new RegistroAnalisis();
  private readonly ordenes = new Map<string, OrdenPreparada>();

  constructor(
    private readonly mcp: ClienteMcpTrader,
    private readonly memoria: MemoriaTrader,
    private readonly modo: ModoTrading = 'paper',
    private readonly tradingViewDesktop?: TradingViewDesktop,
    private readonly mt5Local?: Mt5Local,
    private readonly tradingViewWeb?: NavegadorQuantum,
    private readonly eventos?: EventosTrader,
    /** Cliente del servidor MCP que levanta MetaTrader 5 en 127.0.0.1:22346. */
    private readonly mt5Mcp?: Mt5Mcp,
    /** Bitácora: los números salen del historial de MT5, las anotaciones de acá. */
    private readonly bitacora?: BitacoraTrader,
    /** Estrategia activa y saldos de referencia: de acá salen los límites que se hacen cumplir. */
    private readonly almacenLimites?: AlmacenLimites,
    /** El trader de esta instalación (`trader/perfil-trader.ts`). */
    private readonly nombrePerfil?: string,
  ) {}

  async estrategiaActiva(): Promise<string | null> {
    return this.almacenLimites ? this.almacenLimites.estrategiaActiva() : null;
  }

  /** Sólo lectura: cambiar de perfil es del panel, no del modelo. */
  async perfil(): Promise<unknown> {
    const estrategias = await this.memoria.buscarPorCategoria('estrategia', 200);
    const nombres = [...new Set(estrategias.map((e) => String(e.datos?.['nombre'] ?? '')).filter(Boolean))];
    return {
      perfil: this.nombrePerfil ?? null,
      estrategiaActiva: await this.estrategiaActiva(),
      estrategiasGuardadas: nombres,
      comoCambiarlo: 'El perfil se cambia desde el Centro de control, pestaña Resumen, y se aplica al reiniciar la app.',
    };
  }

  /** Nunca frena ni hace fallar la accion real que lo dispara. */
  private registrarEvento(tipo: Parameters<EventosTrader['registrar']>[0], datos: Record<string, unknown> = {}): void {
    void this.eventos?.registrar(tipo, datos).catch(() => {});
  }

  async estadoGrafico(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return como(tv.estadoGrafico(), ErrorTradingView);
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return como(this.tradingViewWeb.estadoTradingView(), ErrorTradingView);
    }
    if (!this.mcp.estaConfigurado()) throw new ErrorTradingView('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return como(this.mcp.llamarHerramienta('tradingview_get_chart_state', {}), ErrorTradingView);
  }

  /**
   * Captura un snapshot ligero del estado actual para usar como "antes" en
   * verificarCambio(). Incluye symbol, resolution, estudios (id + nombre,
   * ej. "MBB" para Bandas de Bollinger -- sin el nombre el modelo no puede
   * saber cual id corresponde a que indicador) y precio actual.
   */
  async capturarEstado(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Capturar estado necesita TradingView Desktop conectado.');
    }
    const estado = await como(tv.estadoGrafico(), ErrorTradingView) as Record<string, unknown>;
    const estudios = Array.isArray(estado.studies)
      ? (estado.studies as Array<{ id: string; name?: string }>)
      : [];
    return {
      symbol: estado.symbol,
      resolution: estado.resolution,
      studiesCount: estudios.length,
      // Antes esto era solo el id (studyIds: ["xj3k2...", ...]) -- una lista
      // de identificadores internos de TradingView sin ningún nombre. El
      // modelo no tiene forma de saber cuál de esos ids es "Bollinger
      // Bands" (que en TradingView aparece como "MBB"), así que cualquier
      // pedido de eliminar/ocultar/verificar un indicador que la persona no
      // agregó en el mismo turno fallaba siempre, no a veces. Visto en vivo
      // el 2026-08-24: dijo "las Bandas de Bollinger no están activas"
      // mirando un gráfico que las tenía puestas.
      studies: estudios.map((s) => ({ id: s.id, name: s.name })),
      precio: estado.precio,
      timestamp: Date.now(),
    };
  }

  /**
   * Verificador universal: OBSERVAR → ACTUAR → OBSERVAR → COMPARAR → CONFIRMAR.
   * Compara un snapshot "antes" (de capturarEstado()) con el estado actual y
   * devuelve qué cambió. Nunca asumir que una tool que devolvió éxito produjo
   * realmente el cambio esperado.
   */
  async verificarCambio(antes: Record<string, unknown>): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Verificar cambio necesita TradingView Desktop conectado.');
    }
    const estado = await como(tv.estadoGrafico(), ErrorTradingView) as Record<string, unknown>;
    const estudiosDespues = Array.isArray(estado.studies)
      ? (estado.studies as Array<{ id: string; name?: string }>)
      : [];
    const despues = {
      symbol: estado.symbol,
      resolution: estado.resolution,
      studiesCount: estudiosDespues.length,
      studies: estudiosDespues.map((s) => ({ id: s.id, name: s.name })),
      precio: estado.precio,
    };

    const cambios: string[] = [];

    if (antes.symbol !== despues.symbol) cambios.push(`symbol: ${antes.symbol} → ${despues.symbol}`);
    if (antes.resolution !== despues.resolution) cambios.push(`resolution: ${antes.resolution} → ${despues.resolution}`);

    // Diferenciar por id (dos indicadores pueden compartir nombre), pero
    // reportar el nombre: un id sin nombre no le sirve de nada al modelo
    // para decir qué cambió. Antes esto comparaba puros ids ("indicadores
    // eliminados: xj3k2...") -- informacion tecnicamente correcta e inutil.
    const antesStudies = (antes.studies as Array<{ id: string; name?: string }>) ?? [];
    const despuesStudies = despues.studies;
    const nombrar = (s: { id: string; name?: string }) => s.name || s.id;
    const agregados = despuesStudies.filter((s) => !antesStudies.some((a) => a.id === s.id));
    const eliminados = antesStudies.filter((a) => !despuesStudies.some((s) => s.id === a.id));
    if (agregados.length > 0) cambios.push(`indicadores agregados: ${agregados.map(nombrar).join(', ')}`);
    if (eliminados.length > 0) cambios.push(`indicadores eliminados: ${eliminados.map(nombrar).join(', ')}`);

    const antesCount = (antes.studiesCount as number) ?? 0;
    if (despues.studiesCount !== antesCount) {
      cambios.push(`studiesCount: ${antesCount} → ${despues.studiesCount}`);
    }

    return {
      huboCambios: cambios.length > 0,
      cambios,
      antes: { symbol: antes.symbol, resolution: antes.resolution, studiesCount: antes.studiesCount },
      despues: { symbol: despues.symbol, resolution: despues.resolution, studiesCount: despues.studiesCount },
    };
  }

  async cambiarSimbolo(simbolo: string): Promise<unknown> {
    const normalizado = simboloTradingView(simbolo);
    if (!/^[A-Z0-9._:/!-]{1,40}$/.test(normalizado)) throw new ErrorValidacion('Símbolo inválido.');
    this.registrarEvento('ACTIVO_CAMBIADO', { simbolo: normalizado });
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return como(tv.cambiarSimbolo(normalizado), ErrorTradingView);
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return como(this.tradingViewWeb.cambiarSimboloTradingView(normalizado), ErrorTradingView);
    }
    if (!this.mcp.estaConfigurado()) throw new ErrorTradingView('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return como(this.mcp.llamarHerramienta('chart_set_symbol', { symbol: normalizado }), ErrorTradingView);
  }

  async cambiarTemporalidad(temporalidad: string): Promise<unknown> {
    const normalizada = temporalidad.trim().toUpperCase();
    if (!/^(\d{1,4}|[DWM])$/.test(normalizada)) throw new ErrorValidacion('Temporalidad inválida.');
    this.registrarEvento('TIMEFRAME_CAMBIADO', { temporalidad: normalizada });
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) return como(tv.cambiarTemporalidad(normalizada), ErrorTradingView);
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return como(this.tradingViewWeb.cambiarTemporalidadTradingView(normalizada), ErrorTradingView);
    }
    if (!this.mcp.estaConfigurado()) throw new ErrorTradingView('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return como(this.mcp.llamarHerramienta('chart_set_timeframe', { timeframe: normalizada }), ErrorTradingView);
  }

  /**
   * Sólo TradingView Desktop: no hay forma de leer otra temporalidad sin
   * cambiar la que el usuario tiene abierta, y eso significa manipular el
   * gráfico activo — algo que no tiene sentido pedirle a la copia Web
   * compartida ni al MCP externo.
   */
  async multiTemporalidad(temporalidades: unknown): Promise<unknown> {
    if (!Array.isArray(temporalidades) || temporalidades.length === 0) {
      throw new ErrorValidacion('Falta la lista de temporalidades a comparar.');
    }
    const normalizadas = temporalidades.slice(0, 5).map((t) => String(t).trim().toUpperCase());
    for (const t of normalizadas) {
      if (!/^(\d{1,4}|[DWM])$/.test(t)) throw new ErrorValidacion(`Temporalidad inválida: ${t}.`);
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Comparar temporalidades necesita TradingView Desktop conectado.');
    }
    return como(tv.estadoMultiTemporalidad(normalizadas), ErrorTradingView);
  }

  /** Sólo TradingView Desktop: usa el diálogo real de Indicadores, no existe vía MCP ni Web. */
  async agregarIndicador(nombre: unknown): Promise<unknown> {
    const texto = String(nombre ?? '').trim();
    if (!texto) throw new ErrorValidacion('Falta el nombre del indicador.');
    if (texto.length > 60) throw new ErrorValidacion('Nombre de indicador demasiado largo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Agregar indicadores necesita TradingView Desktop conectado.');
    }
    return como(tv.agregarIndicador(texto), ErrorTradingView);
  }

  /** Ajusta parámetros de un indicador ya agregado, por el entity_id que devolvió agregarIndicador. */
  async configurarIndicador(entityId: unknown, inputs: unknown): Promise<unknown> {
    const id = String(entityId ?? '').trim();
    if (!id) throw new ErrorValidacion('Falta el entity_id del indicador.');
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || Object.keys(inputs).length === 0) {
      throw new ErrorValidacion('Falta al menos un parámetro a ajustar.');
    }
    const normalizados: Record<string, number> = {};
    for (const [clave, valor] of Object.entries(inputs as Record<string, unknown>)) {
      const numero = Number(valor);
      if (!Number.isFinite(numero)) throw new ErrorValidacion(`El valor de "${clave}" debe ser numérico.`);
      normalizados[clave] = numero;
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Configurar indicadores necesita TradingView Desktop conectado.');
    }
    return como(tv.configurarIndicador(id, normalizados), ErrorTradingView);
  }

  /** Elimina un indicador por nombre visible o entity_id y verifica el resultado. */
  async eliminarIndicador(entityId: unknown, nombre: unknown): Promise<unknown> {
    const id = String(entityId ?? '').trim();
    const texto = String(nombre ?? '').trim();
    if (!id && !texto) throw new ErrorValidacion('Falta el nombre o el entity_id del indicador.');
    if (id.length > 120) throw new ErrorValidacion('entity_id de indicador demasiado largo.');
    if (texto.length > 120) throw new ErrorValidacion('Nombre de indicador demasiado largo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Eliminar indicadores necesita TradingView Desktop conectado.');
    }
    return como(tv.eliminarIndicador(id || undefined, texto || undefined), ErrorTradingView);
  }

  /** Muestra u oculta un indicador por su entity_id. Sólo TradingView Desktop. */
  async alternarIndicador(entityId: unknown, visible: boolean): Promise<unknown> {
    const id = String(entityId ?? '').trim();
    if (!id) throw new ErrorValidacion('Falta el entity_id del indicador.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Mostrar/ocultar indicadores necesita TradingView Desktop conectado.');
    }
    return como(tv.alternarIndicador(id, visible), ErrorTradingView);
  }

  /**
   * Último recurso cuando no hay API interna: cerrar diálogos, tildar
   * casilleros de estilo (el fill de Bollinger Bands, que TradingView
   * documenta como no soportado vía API). Sólo TradingView Desktop.
   */
  async buscarEnPantalla(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Buscar en pantalla necesita TradingView Desktop conectado.');
    }
    return como(tv.buscarEnPantalla(), ErrorTradingView);
  }

  async clickearEnPantalla(args: Record<string, unknown>): Promise<unknown> {
    const control = String(args['control'] ?? '').trim();
    if (!control) throw new ErrorValidacion('Falta el control a clickear.');
    const textoRespaldo = typeof args['texto'] === 'string' ? args['texto'] : undefined;
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Clickear en pantalla necesita TradingView Desktop conectado.');
    }
    return como(
      tv.clickearEnPantalla(control, args['confirmado'] === true, textoRespaldo),
      ErrorTradingView,
    );
  }

  async dibujarNivel(args: Record<string, unknown>): Promise<unknown> {
    const precio = numeroPositivo(args['precio'], 'precio')!;
    const etiqueta = String(args['etiqueta'] ?? '').trim().slice(0, 120);
    const color = String(args['color'] ?? 'amarillo').trim().slice(0, 30);
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) {
      return como(tv.dibujarNivel(precio, etiqueta, color), ErrorTradingView);
    }
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      return como(this.tradingViewWeb.dibujarNivelTradingView(precio, etiqueta, color), ErrorTradingView);
    }
    if (!this.mcp.estaConfigurado()) throw new ErrorTradingView('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return como(
      this.mcp.llamarHerramienta('tradingview_draw_level', { precio, etiqueta, color }),
      ErrorTradingView,
    );
  }

  /**
   * Línea vertical en el tiempo de una vela concreta.
   *
   * La capacidad ya existía y estaba probada, pero **nadie la había expuesto
   * como herramienta**: por eso el asistente le decía al usuario que TradingView
   * no tenía cómo marcar verticales, que era falso. Sólo TradingView Desktop.
   */
  async dibujarLineaVertical(args: Record<string, unknown>): Promise<unknown> {
    const tiempo = String(args['tiempo'] ?? 'precio_actual').trim();
    const momentos = ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'];
    if (!momentos.includes(tiempo)) {
      throw new ErrorValidacion(`tiempo debe ser uno de: ${momentos.join(', ')}.`);
    }
    const etiqueta = String(args['etiqueta'] ?? '').trim().slice(0, 120);
    const color = String(args['color'] ?? 'amarillo').trim().slice(0, 30);
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('La línea vertical necesita TradingView Desktop conectado.');
    }
    return como(
      tv.dibujarLineaVertical(tiempo as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta, color),
      ErrorTradingView,
    );
  }

  /** Sólo TradingView Desktop: la barra de tabs vive en su propia ventana Electron. */
  async listarPestanas(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Listar pestañas necesita TradingView Desktop conectado.');
    }
    return como(tv.listarPestanas(), ErrorTradingView);
  }

  async cambiarPestana(args: Record<string, unknown>): Promise<unknown> {
    const id = String(args['id'] ?? '').trim();
    if (!id) throw new ErrorValidacion('Falta el id de la pestaña.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Cambiar de pestaña necesita TradingView Desktop conectado.');
    }
    return como(tv.cambiarPestana(id), ErrorTradingView);
  }

  async nuevaPestana(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Abrir una pestaña necesita TradingView Desktop conectado.');
    }
    return como(tv.nuevaPestana(), ErrorTradingView);
  }

  async cerrarPestana(args: Record<string, unknown>): Promise<unknown> {
    const id = String(args['id'] ?? '').trim();
    if (!id) throw new ErrorValidacion('Falta el id de la pestaña.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Cerrar una pestaña necesita TradingView Desktop conectado.');
    }
    return como(tv.cerrarPestana(id), ErrorTradingView);
  }

  private static readonly PUNTOS_TENDENCIA = ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'] as const;

  /** Sólo TradingView Desktop: lee bars.valueAt() real, no existe vía MCP ni Web. */
  async dibujarTendencia(args: Record<string, unknown>): Promise<unknown> {
    const puntos = ServicioTrader.PUNTOS_TENDENCIA;
    const desde = args['desde'];
    const hasta = args['hasta'];
    if (!puntos.includes(desde as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"desde" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (!puntos.includes(hasta as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"hasta" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (desde === hasta) throw new ErrorValidacion('"desde" y "hasta" no pueden ser el mismo punto.');
    const etiqueta = String(args['etiqueta'] ?? '').trim().slice(0, 120);
    const color = String(args['color'] ?? 'amarillo').trim().slice(0, 30);
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Dibujar una tendencia necesita TradingView Desktop conectado.');
    }
    return como(
      tv.dibujarTendencia(
        desde as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        hasta as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        etiqueta,
        color,
      ),
      ErrorTradingView,
    );
  }

  /** Los dibujos de TradingView con sus puntos (precio y hora). Sólo lectura. */
  async leerDibujos(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Leer los dibujos necesita TradingView Desktop conectado.');
    }
    return como(tv.leerDibujosConPuntos(), ErrorTradingView);
  }

  async dibujarFibonacci(args: Record<string, unknown>): Promise<unknown> {
    // Con los dos precios de un swing (de trader_estructura_precio) se tira
    // entre esos puntos exactos; si no, como siempre, max/min de 30 velas.
    const desdePrecio = Number(args['desde_precio']);
    const hastaPrecio = Number(args['hasta_precio']);
    if (args['desde_precio'] !== undefined || args['hasta_precio'] !== undefined) {
      if (!Number.isFinite(desdePrecio) || !Number.isFinite(hastaPrecio) || desdePrecio <= 0 || hastaPrecio <= 0) {
        throw new ErrorValidacion('desde_precio y hasta_precio tienen que ser dos precios positivos.');
      }
      if (desdePrecio === hastaPrecio) throw new ErrorValidacion('desde_precio y hasta_precio no pueden ser iguales.');
      const tvPrecios = this.tradingViewDesktop;
      if (!tvPrecios || !(await tvPrecios.disponible())) {
        throw new ErrorTradingView('Dibujar un Fibonacci necesita TradingView Desktop conectado.');
      }
      const etiquetaPrecios = String(args['etiqueta'] ?? 'Fibonacci').trim().slice(0, 120);
      return como(tvPrecios.dibujarFibonacciPorPrecios(desdePrecio, hastaPrecio, etiquetaPrecios), ErrorTradingView);
    }
    const puntos = ServicioTrader.PUNTOS_TENDENCIA;
    const desde = args['desde'];
    const hasta = args['hasta'];
    if (!puntos.includes(desde as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"desde" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (!puntos.includes(hasta as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"hasta" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (desde === hasta) throw new ErrorValidacion('"desde" y "hasta" no pueden ser el mismo punto.');
    const etiqueta = String(args['etiqueta'] ?? 'Fibonacci').trim().slice(0, 120);
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Dibujar un Fibonacci necesita TradingView Desktop conectado.');
    }
    return como(
      tv.dibujarFibonacci(
        desde as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        hasta as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        etiqueta,
      ),
      ErrorTradingView,
    );
  }

  async dibujarRectangulo(args: Record<string, unknown>): Promise<unknown> {
    const puntos = ServicioTrader.PUNTOS_TENDENCIA;
    const desde = args['desde'];
    const hasta = args['hasta'];
    if (!puntos.includes(desde as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"desde" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (!puntos.includes(hasta as (typeof puntos)[number])) {
      throw new ErrorValidacion(`"hasta" invalido. Validos: ${puntos.join(', ')}.`);
    }
    if (desde === hasta) throw new ErrorValidacion('"desde" y "hasta" no pueden ser el mismo punto.');
    const etiqueta = String(args['etiqueta'] ?? 'Rectángulo').trim().slice(0, 120);
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Dibujar un rectángulo necesita TradingView Desktop conectado.');
    }
    return como(
      tv.dibujarRectangulo(
        desde as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        hasta as 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
        etiqueta,
      ),
      ErrorTradingView,
    );
  }

  /**
   * Símbolo del gráfico conectado, o null si no se pudo leer.
   *
   * Devolver null a propósito: si no hay gráfico legible, el candado se
   * aparta y deja que el dibujo dé su propio error ("necesita TradingView
   * Desktop conectado"), que es más útil que hablar de análisis cuando no hay
   * nada conectado.
   */
  private async simboloActual(): Promise<string | null> {
    const tv = this.tradingViewDesktop;
    if (!tv || typeof tv.estadoGrafico !== 'function') return null;
    try {
      if (!(await tv.disponible())) return null;
      const estado = (await tv.estadoGrafico()) as Record<string, unknown> | null;
      const simbolo = typeof estado?.['symbol'] === 'string' ? estado['symbol'].trim() : '';
      return simbolo || null;
    } catch {
      return null;
    }
  }

  /**
   * Anota que una herramienta de análisis corrió sobre el gráfico.
   *
   * Lo llama `herramientas.ts` desde los casos de análisis, después de que la
   * llamada salió bien: si falló, no hay nada que registrar.
   */
  async registrarAnalisis(herramienta: string): Promise<void> {
    this.analisisPrevio.registrar(herramienta, await this.simboloActual());
  }

  /** Niega marcar una entrada si no hay análisis fresco del símbolo actual. */
  private async exigirAnalisisPrevio(): Promise<void> {
    const simbolo = await this.simboloActual();
    if (simbolo === null) return;
    const veredicto = this.analisisPrevio.veredicto(simbolo);
    if (veredicto.motivo !== 'ok') {
      throw new ErrorValidacion(mensajeDeBloqueo(simbolo, veredicto));
    }
  }

  async dibujarLongPosition(args: Record<string, unknown>): Promise<unknown> {
    // Primero el proceso, después los números: si no analicé el símbolo, los
    // precios de la entrada dan igual — no corresponde dibujar nada todavía.
    await this.exigirAnalisisPrevio();
    const entrada = Number(args['entrada']);
    const sl = Number(args['sl']);
    const ratio = numeroPositivo(args['ratio'], 'ratio', false);
    let tp = Number(args['tp']);
    if (!entrada || !sl) throw new ErrorValidacion('Faltan entrada o sl.');
    if (!tp) {
      if (!ratio) {
        throw new ErrorValidacion('Falta tp, o mandá "ratio" (ej. 2 para una relación 1:2) para que se calcule solo.');
      }
      if (ratio > RATIO_RIESGO_BENEFICIO_MAXIMO) {
        throw new ErrorValidacion(`ratio demasiado alto (${ratio}). Máximo razonable: ${RATIO_RIESGO_BENEFICIO_MAXIMO}.`);
      }
      tp = calcularTakeProfitPorRatio(entrada, sl, ratio, 'long');
    }
    const etiqueta = String(args['etiqueta'] ?? 'Long').trim().slice(0, 60);
    // Un long con el stop arriba y el objetivo abajo es un short mal escrito.
    // El dibujo usa Math.abs(), así que sin este control saldría un cuadro
    // prolijo con el stop del lado equivocado: el peor error posible acá.
    // Ya pasó: propuso "compra" con entrada 53180, sl 53532 y tp 53000.
    if (!(sl < entrada && entrada < tp)) {
      throw new ErrorValidacion(
        `Un long necesita sl < entrada < tp y vino sl=${sl}, entrada=${entrada}, tp=${tp}. ` +
          'Si lo que querés marcar es una venta, usá trader_dibujar_short_position.',
      );
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Dibujar posición long necesita TradingView Desktop conectado.');
    }
    return como(tv.dibujarLongPosition(entrada, sl, tp, etiqueta), ErrorTradingView);
  }

  async dibujarShortPosition(args: Record<string, unknown>): Promise<unknown> {
    await this.exigirAnalisisPrevio();
    const entrada = Number(args['entrada']);
    const sl = Number(args['sl']);
    const ratio = numeroPositivo(args['ratio'], 'ratio', false);
    let tp = Number(args['tp']);
    if (!entrada || !sl) throw new ErrorValidacion('Faltan entrada o sl.');
    if (!tp) {
      if (!ratio) {
        throw new ErrorValidacion('Falta tp, o mandá "ratio" (ej. 2 para una relación 1:2) para que se calcule solo.');
      }
      if (ratio > RATIO_RIESGO_BENEFICIO_MAXIMO) {
        throw new ErrorValidacion(`ratio demasiado alto (${ratio}). Máximo razonable: ${RATIO_RIESGO_BENEFICIO_MAXIMO}.`);
      }
      tp = calcularTakeProfitPorRatio(entrada, sl, ratio, 'short');
    }
    const etiqueta = String(args['etiqueta'] ?? 'Short').trim().slice(0, 60);
    // Espejo del long: en una venta el stop va arriba y el objetivo abajo.
    if (!(tp < entrada && entrada < sl)) {
      throw new ErrorValidacion(
        `Un short necesita tp < entrada < sl y vino tp=${tp}, entrada=${entrada}, sl=${sl}. ` +
          'Si lo que querés marcar es una compra, usá trader_dibujar_long_position.',
      );
    }
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Dibujar posición short necesita TradingView Desktop conectado.');
    }
    return como(tv.dibujarShortPosition(entrada, sl, tp, etiqueta), ErrorTradingView);
  }

  /** Sólo TradingView Desktop: usa _chartWidgetCollection.setLayout(). */
  async cambiarLayout(layout: unknown): Promise<unknown> {
    const texto = String(layout ?? '').trim();
    if (!texto) throw new ErrorValidacion('Falta el layout.');
    if (!/^[1-8][hv]?$/.test(texto)) throw new ErrorValidacion(`Layout inválido: "${texto}". Valores válidos: 1, 2, 3, 4 (opcionalmente con h/v, ej. 2v).`);
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Cambiar layout necesita TradingView Desktop conectado.');
    }
    return como(tv.cambiarLayout(texto), ErrorTradingView);
  }

  /** Lee los símbolos del panel de Watchlist. Sólo TradingView Desktop. */
  async leerWatchlist(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Leer watchlist necesita TradingView Desktop conectado.');
    }
    return como(tv.leerWatchlist(), ErrorTradingView);
  }

  async obtenerOhlcv(limite: unknown): Promise<unknown> {
    const cantidad = Math.trunc(Number(limite ?? 200));
    if (!Number.isFinite(cantidad) || cantidad < 1 || cantidad > 500) throw new ErrorValidacion('limite debe estar entre 1 y 500.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Leer OHLCV necesita TradingView Desktop conectado.');
    return como(tv.ohlcvAcotado(cantidad), ErrorTradingView);
  }

  async obtenerQuote(simbolo: unknown): Promise<unknown> {
    const texto = String(simbolo ?? '').trim();
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Leer una cotización necesita TradingView Desktop conectado.');
    return como(tv.quoteReal(texto || undefined), ErrorTradingView);
  }

  async valoresIndicadores(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Leer indicadores necesita TradingView Desktop conectado.');
    return como(tv.valoresEstudiosActuales(), ErrorTradingView);
  }

  async listarAlertas(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Listar alertas necesita TradingView Desktop conectado.');
    return como(tv.listarAlertas(), ErrorTradingView);
  }

  async eliminarAlertas(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) throw new ErrorValidacion('Borrar alertas requiere confirmación expresa del usuario.');
    const ids = Array.isArray(args['alert_ids']) ? args['alert_ids'].filter((id) => typeof id === 'string' || typeof id === 'number') : [];
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Borrar alertas necesita TradingView Desktop conectado.');
    return como(tv.eliminarAlertas({ delete_all: args['delete_all'] === true, alert_ids: ids }), ErrorTradingView);
  }

  async obtenerFuentePine(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Leer Pine necesita TradingView Desktop conectado.');
    return como(tv.obtenerFuentePine(), ErrorTradingView);
  }

  async establecerFuentePine(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) throw new ErrorValidacion('Reemplazar el código Pine requiere confirmación expresa del usuario.');
    const source = String(args['source'] ?? '');
    if (!source.trim()) throw new ErrorValidacion('Falta el código fuente Pine.');
    if (source.length > 100_000) throw new ErrorValidacion('El código Pine supera el máximo de 100.000 caracteres.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Editar Pine necesita TradingView Desktop conectado.');
    return como(tv.establecerFuentePine(source), ErrorTradingView);
  }

  async obtenerErroresPine(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Leer errores Pine necesita TradingView Desktop conectado.');
    return como(tv.obtenerErroresPine(), ErrorTradingView);
  }

  async compilarPine(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Compilar Pine necesita TradingView Desktop conectado.');
    return como(tv.compilarPine(), ErrorTradingView);
  }

  async listarPaneles(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Listar paneles necesita TradingView Desktop conectado.');
    return como(tv.listarPaneles(), ErrorTradingView);
  }

  async enfocarPanel(index: unknown): Promise<unknown> {
    const indice = Number(index);
    if (!Number.isInteger(indice) || indice < 0) throw new ErrorValidacion('index debe ser un entero no negativo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Enfocar un panel necesita TradingView Desktop conectado.');
    return como(tv.enfocarPanel(indice), ErrorTradingView);
  }

  async establecerSimboloPanel(args: Record<string, unknown>): Promise<unknown> {
    const indice = Number(args['index']);
    const simbolo = simboloTradingView(String(args['simbolo'] ?? ''));
    if (!Number.isInteger(indice) || indice < 0) throw new ErrorValidacion('index debe ser un entero no negativo.');
    if (!simbolo) throw new ErrorValidacion('Falta simbolo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Cambiar un panel necesita TradingView Desktop conectado.');
    return como(tv.establecerSimboloPanel(indice, simbolo), ErrorTradingView);
  }

  async agregarWatchlist(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) throw new ErrorValidacion('Modificar el Watchlist requiere confirmación expresa del usuario.');
    const symbols = Array.isArray(args['simbolos']) ? args['simbolos'].map(String).map(simboloTradingView).filter(Boolean).slice(0, 30) : [];
    if (!symbols.length) throw new ErrorValidacion('Falta al menos un símbolo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Modificar el Watchlist necesita TradingView Desktop conectado.');
    return como(symbols.length === 1 ? tv.agregarWatchlist(symbols[0]!) : tv.agregarWatchlistLote(symbols), ErrorTradingView);
  }

  async quitarWatchlist(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) throw new ErrorValidacion('Modificar el Watchlist requiere confirmación expresa del usuario.');
    const symbols = Array.isArray(args['simbolos']) ? args['simbolos'].map(String).map(simboloTradingView).filter(Boolean).slice(0, 30) : [];
    if (!symbols.length) throw new ErrorValidacion('Falta al menos un símbolo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Modificar el Watchlist necesita TradingView Desktop conectado.');
    return como(tv.quitarWatchlist(symbols), ErrorTradingView);
  }

  async gestionarReplay(accion: string, args: Record<string, unknown>): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Replay necesita TradingView Desktop conectado.');
    if (accion === 'estado') return como(tv.estadoReplay(), ErrorTradingView);
    if (accion === 'iniciar') return como(tv.iniciarReplay(String(args['fecha'] ?? '').trim() || undefined), ErrorTradingView);
    if (accion === 'avanzar') return como(tv.avanzarReplay(), ErrorTradingView);
    if (accion === 'autoplay') return como(tv.alternarAutoplayReplay(args['demora_ms'] === undefined ? undefined : Number(args['demora_ms'])), ErrorTradingView);
    if (accion === 'detener') return como(tv.detenerReplay(), ErrorTradingView);
    throw new ErrorValidacion(`Acción Replay desconocida: ${accion}.`);
  }

  async resultadosEstrategia(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Strategy Tester necesita TradingView Desktop conectado.');
    return como(tv.resultadosEstrategia(), ErrorTradingView);
  }

  async operacionesEstrategia(maxTrades: unknown): Promise<unknown> {
    const limite = Math.trunc(Number(maxTrades ?? 20));
    if (!Number.isFinite(limite) || limite < 1 || limite > 100) throw new ErrorValidacion('max_trades debe estar entre 1 y 100.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) throw new ErrorTradingView('Strategy Tester necesita TradingView Desktop conectado.');
    return como(tv.operacionesEstrategia(limite), ErrorTradingView);
  }

  /** Elimina un dibujo por entity_id. Sólo TradingView Desktop. */
  async eliminarDibujo(entityId: unknown): Promise<unknown> {
    const id = String(entityId ?? '').trim();
    if (!id) throw new ErrorValidacion('Falta el entity_id del dibujo.');
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Eliminar dibujos necesita TradingView Desktop conectado.');
    }
    return como(tv.eliminarDibujo(id), ErrorTradingView);
  }

  /** Elimina TODOS los dibujos del gráfico. Sólo TradingView Desktop. */
  async eliminarTodosLosDibujos(): Promise<unknown> {
    const tv = this.tradingViewDesktop;
    if (!tv || !(await tv.disponible())) {
      throw new ErrorTradingView('Eliminar dibujos necesita TradingView Desktop conectado.');
    }
    return como(tv.eliminarTodosLosDibujos(), ErrorTradingView);
  }

  async crearAlerta(args: Record<string, unknown>): Promise<unknown> {
    if (args['confirmado'] !== true) {
      throw new ErrorValidacion('La alerta requiere confirmacion expresa del usuario.');
    }
    const condicion = String(args['condicion'] ?? '').trim().slice(0, 500);
    const mensaje = String(args['mensaje'] ?? '').trim().slice(0, 500);
    const tv = this.tradingViewDesktop;
    if (tv && await tv.disponible()) {
      const encontrado = condicion.replace(',', '.').match(/\d+(?:\.\d+)?/);
      if (!encontrado) throw new ErrorValidacion('La condición debe incluir el precio de la alerta.');
      return como(tv.crearAlerta(condicion, Number(encontrado[0]), mensaje), ErrorTradingView);
    }
    if (this.tradingViewWeb && await this.tradingViewWeb.tradingViewDisponible()) {
      const encontrado = condicion.replace(',', '.').match(/\d+(?:\.\d+)?/);
      if (!encontrado) throw new ErrorValidacion('La condicion debe incluir el precio de la alerta.');
      return como(
        this.tradingViewWeb.crearAlertaTradingView(condicion, Number(encontrado[0]), mensaje),
        ErrorTradingView,
      );
    }
    if (!this.mcp.estaConfigurado()) throw new ErrorTradingView('Primero conecta TradingView Web o Desktop desde el panel. No hace falta configurar ninguna URL.');
    return como(
      this.mcp.llamarHerramienta('tradingview_create_alert', {
        simbolo: String(args['simbolo'] ?? '').trim().toUpperCase(),
        condicion,
        mensaje,
      }),
      ErrorTradingView,
    );
  }

  /**
   * Estado de MT5.
   *
   * El puente manda porque es el único que sabe arrancar el terminal y el
   * único que tiene `order_check`. Si el MCP además responde, se le suma la
   * cuenta y las posiciones, que es justo lo que el puente no expone.
   */
  async estadoMt5(): Promise<unknown> {
    const base =
      this.mt5Local && (await this.mt5Local.disponible())
        ? { source: 'mt5_local', ...(await como(this.mt5Local.estado(), ErrorMt5)) }
        : {
            source: 'mt5_local',
            conectado: false,
            cuentas: [] as string[],
            detalle: 'MT5 no esta conectado. Abrilo, inicia sesion y usa Conectar en el panel.',
          };
    if (!this.mt5Mcp?.hayClave()) return base;
    if (!(await this.mt5Mcp.disponible())) {
      // Sin conexión al MCP el estado sigue siendo el del puente: no se le
      // agrega al usuario un `ECONNREFUSED` al lado de un MT5 que ya sabe
      // que está apagado.
      return { ...base, mcp: { activo: false } };
    }

    // Dos lecturas en paralelo y falla parcial tolerada: si una de las dos se
    // cae, que el usuario igual vea la otra. Un solo `Promise.all` acá haría
    // que un fallo de posiciones tirara abajo el estado entero de la cuenta.
    const [cuenta, posiciones] = await Promise.allSettled([
      this.mt5Mcp.llamar('get_trading_account_info', {}),
      this.mt5Mcp.llamar('get_trading_open_positions', {}),
    ]);
    const razon = (m: PromiseRejectedResult) => (m.reason instanceof Error ? m.reason.message : String(m.reason));
    return {
      ...base,
      mcp: {
        activo: cuenta.status === 'fulfilled',
        ...(cuenta.status === 'fulfilled'
          ? { cuenta: cuenta.value }
          : { errorMcp: razon(cuenta) }),
        ...(posiciones.status === 'fulfilled'
          ? { posiciones: posiciones.value }
          : { errorPosiciones: razon(posiciones) }),
      },
    };
  }

  /**
   * Puerta única del modelo hacia el MCP de MetaTrader 5.
   *
   * El nombre de la herramienta pasa por la whitelist de `Mt5Mcp.llamar()`,
   * que es código: acá sólo se valida que venga y que la conexión exista.
   */
  async traderMt5(args: Record<string, unknown>): Promise<unknown> {
    const herramienta = String(args['herramienta'] ?? '').trim();
    if (!herramienta) throw new ErrorValidacion('Falta el nombre de la herramienta de MetaTrader 5.');
    if (!this.mt5Mcp) throw new ErrorMt5('MetaTrader 5 no esta disponible. Usa Conectar MT5 desde el panel.');
    const argumentos = args['argumentos'];
    if (argumentos !== undefined && (argumentos === null || typeof argumentos !== 'object' || Array.isArray(argumentos))) {
      throw new ErrorValidacion('argumentos debe ser un objeto.');
    }
    if (!this.mt5Mcp.hayClave()) {
      throw new ErrorMt5(
        'Falta parear la clave del MCP: en MetaTrader 5 andá a Opciones → MCP → Copiar y pegala una vez en Conectar MT5.',
      );
    }
    const args2 = { ...((argumentos ?? {}) as Record<string, unknown>) };
    const pedido = typeof args2['symbol'] === 'string' ? (args2['symbol'] as string) : '';
    const simbolo = pedido ? await this.simboloDelBroker(pedido) : '';
    if (simbolo) args2['symbol'] = simbolo;
    const dato = await como(this.mt5Mcp.llamar(herramienta, args2), ErrorMt5);
    if (!LECTURAS_DE_PRECIO.has(herramienta) || !dato || typeof dato !== 'object' || Array.isArray(dato)) return dato;
    return {
      ...(anotarSpread(dato) as Record<string, unknown>),
      ...(simbolo && simbolo !== pedido ? { simboloPedido: pedido, simboloBroker: simbolo } : {}),
      contexto: contextoDeMercado(new Date(), simbolo || pedido),
    };
  }

  /**
   * Velas de MT5 de los últimos `dias` a un CSV en la PC: para la fábrica.
   * Devuelve la ruta, no las velas (el RPC con el motor no lleva más de 15 KB).
   */
  async exportarVelas(args: Record<string, unknown>, carpeta: string): Promise<unknown> {
    if (!this.mt5Mcp || !this.mt5Mcp.hayClave()) throw new ErrorMt5('MetaTrader 5 no esta conectado por su MCP.');
    const pedido = String(args['simbolo'] ?? '').trim();
    const temporalidad = String(args['temporalidad'] ?? '').trim().toUpperCase();
    const dias = Math.min(400, Math.max(1, Math.round(Number(args['dias'] ?? 30)) || 30));
    if (!pedido) throw new ErrorValidacion('Falta el simbolo.');
    if (!TEMPORALIDADES[temporalidad]) throw new ErrorValidacion(`temporalidad: una de ${Object.keys(TEMPORALIDADES).join(', ')}.`);
    const simbolo = await this.simboloDelBroker(pedido);
    const hasta = new Date();
    const desde = new Date(hasta.getTime() - dias * 86_400_000);
    const velas: Array<Record<string, unknown>> = [];
    for (const [a, b] of tramos(desde, hasta, temporalidad)) {
      const dato = await como(
        this.mt5Mcp.llamar('get_chart_history', {
          symbol: simbolo, period: temporalidad, datetime_from: a.toISOString(), datetime_to: b.toISOString(),
        }),
        ErrorMt5,
      );
      try {
        velas.push(...velasDe(dato));
      } catch {
        // Un tramo sin velas (fin de semana, feriado) no corta la exportación.
      }
    }
    if (!velas.length) throw new ErrorMt5(`MT5 no devolvio velas de ${simbolo} ${temporalidad} en ${dias} dias.`);
    let punto: number | null = null;
    try {
      if (this.mt5Local && (await this.mt5Local.disponible())) punto = (await this.mt5Local.simbolo(simbolo)).punto;
    } catch {
      punto = null;
    }
    const { mkdir, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(carpeta, { recursive: true });
    const ruta = join(carpeta, nombreDeArchivo(simbolo, temporalidad));
    await writeFile(ruta, csvDeVelas(simbolo, temporalidad, punto, velas), 'utf8');
    return { ok: true, ruta, simbolo, temporalidad, dias, velas: velas.length, punto };
  }

  /** Nombres ya resueltos ("US30" → "US30.cash"), por sesión. */
  private readonly simbolosResueltos = new Map<string, string>();

  /**
   * El nombre exacto en este bróker. Primero el puente (mira todos los
   * símbolos), si no la lista de Observación del MCP. Si no hay uno solo, se
   * manda lo pedido y el error de MT5 vuelve tal cual.
   */
  private async simboloDelBroker(pedido: string): Promise<string> {
    const clave = pedido.trim().toUpperCase();
    const guardado = this.simbolosResueltos.get(clave);
    if (guardado) return guardado;
    let nombre: string | null = null;
    // "US30 cash" (dictado) se prueba también como "US30.cash" y "US30cash".
    const variantes = [...new Set([pedido, pedido.trim().replace(/\s+/g, '.'), pedido.replace(/\s+/g, '')])];
    if (this.mt5Local && (await this.mt5Local.disponible().catch(() => false))) {
      for (const v of variantes) {
        try {
          nombre = (await this.mt5Local.simbolo(v)).simbolo;
          break;
        } catch {
          nombre = null;
        }
      }
    }
    if (!nombre && this.mt5Mcp) {
      try {
        nombre = resolverSimbolo(pedido, nombresDeLaLista(await this.mt5Mcp.llamar('get_marketwatch_symbols', {})));
      } catch {
        nombre = null;
      }
    }
    if (!nombre) return pedido;
    this.simbolosResueltos.set(clave, nombre);
    return nombre;
  }

  private exigirBitacora(): BitacoraTrader {
    if (!this.bitacora) throw new ErrorMt5('La bitácora no está disponible en esta sesión.');
    return this.bitacora;
  }

  /**
   * Lee la bitácora: `resumen` para el calendario agregado por día, `dia` para
   * el detalle de una fecha concreta con sus anotaciones.
   *
   * Los números vienen del historial real de MT5 en el momento; si el terminal
   * no contesta, el error se propaga tal cual (nunca se devuelve "sin
   * operaciones" como si fuera un día sin trades).
   */
  async bitacoraLeer(args: Record<string, unknown>): Promise<unknown> {
    const bitacora = this.exigirBitacora();
    const accion = String(args['accion'] ?? 'resumen').trim();

    if (accion === 'dia') {
      const fecha = String(args['fecha'] ?? '').trim();
      if (!fecha) throw new ErrorValidacion('Falta la fecha: usá AAAA-MM-DD.');
      return como(bitacora.detalleDia(fecha), ErrorMt5);
    }
    if (accion !== 'resumen') {
      throw new ErrorValidacion("accion debe ser 'resumen' para el calendario o 'dia' para el detalle.");
    }

    const { desde, hasta } = rangoPedido(args);
    return como(bitacora.resumen(desde, hasta), ErrorMt5);
  }

  /**
   * Psicotrading de un rango: patrones del historial, resultados por emoción y
   * check-ins. `horarioDesde`/`horarioHasta` (HH:MM, hora del bróker) activan
   * el patrón de operar fuera de horario; sin ellos no se evalúa.
   */
  async psicotradingLeer(args: Record<string, unknown>): Promise<unknown> {
    const bitacora = this.exigirBitacora();
    const { desde, hasta } = rangoPedido(args);
    const horarioDesde = String(args['horarioDesde'] ?? '').trim();
    const horarioHasta = String(args['horarioHasta'] ?? '').trim();
    if (!!horarioDesde !== !!horarioHasta) {
      throw new ErrorValidacion('El horario va completo: horarioDesde y horarioHasta (HH:MM), o ninguno.');
    }
    for (const [campo, valor] of [['horarioDesde', horarioDesde], ['horarioHasta', horarioHasta]] as const) {
      if (valor && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(valor)) {
        throw new ErrorValidacion(`${campo}: usá HH:MM (hora del bróker).`);
      }
    }
    return como(
      bitacora.psicologia(desde, hasta, horarioDesde ? { horario: { desde: horarioDesde, hasta: horarioHasta } } : {}),
      ErrorMt5,
    );
  }

  /** Check-in de inicio o cierre de sesión. No toca MT5. */
  async psicotradingCheckin(args: Record<string, unknown>): Promise<unknown> {
    const bitacora = this.exigirBitacora();
    const fecha = String(args['fecha'] ?? '').trim() || fechaIso(new Date());
    // Se valida acá para que un dato mal puesto llegue como VALIDATION_ERROR y
    // el modelo se corrija, en vez de caer como una falla de MT5.
    try {
      validarCheckin(args, new Date().toISOString());
    } catch (error) {
      throw new ErrorValidacion(error instanceof Error ? error.message : String(error));
    }
    return bitacora.registrarCheckin(fecha, args);
  }

  /** Guarda el porqué: anota una operación concreta o el día entero. */
  async bitacoraAnotar(args: Record<string, unknown>): Promise<unknown> {
    const bitacora = this.exigirBitacora();
    const nota = String(args['nota'] ?? '');
    const positionId = String(args['positionId'] ?? '').trim();
    const fecha = String(args['fecha'] ?? '').trim();

    if (positionId) {
      const opcion = (clave: 'emocion' | 'setup' | 'estrategia') =>
        args[clave] !== undefined && String(args[clave]).trim() ? { [clave]: String(args[clave]) } : {};
      const reglas = Array.isArray(args['reglasVioladas'])
        ? (args['reglasVioladas'] as unknown[]).map((r) => String(r))
        : undefined;
      // Si la emoción es de la lista se guarda además con forma (intensidad y
      // momento), que es lo que después se puede contar. Una intensidad o un
      // momento sin emoción reconocida es un error: se perdería sin avisar.
      const hayIntensidad = args['intensidad'] !== undefined && args['intensidad'] !== null;
      const hayMomento = !!String(args['momento'] ?? '').trim();
      let emociones: EmocionRegistrada[] | undefined;
      if (emocionDe(args['emocion'])) {
        try {
          emociones = [validarEmocion(args['emocion'], args['intensidad'], args['momento'])];
        } catch (error) {
          throw new ErrorValidacion(error instanceof Error ? error.message : String(error));
        }
      } else if (hayIntensidad || hayMomento) {
        throw new ErrorValidacion(
          `Para guardar intensidad o momento, la emoción tiene que ser una de: ${
            EMOCIONES.join(', ')
          }.`,
        );
      }
      return como(
        bitacora.anotarOperacion(positionId, {
          nota,
          ...(emociones ? { emociones } : {}),
          ...opcion('emocion'),
          ...opcion('setup'),
          ...opcion('estrategia'),
          ...(reglas ? { reglasVioladas: reglas } : {}),
        }),
        ErrorMt5,
      );
    }
    if (!fecha) {
      throw new ErrorValidacion('Falta la operación (positionId) o la fecha del día (AAAA-MM-DD).');
    }
    // El día admite psicología, errores y si se respetó el plan. La nota queda
    // opcional: se puede anotar sólo "entré sin confirmación" sin redactar nada.
    const psicologia = String(args['psicologia'] ?? '').trim();
    const errores = Array.isArray(args['errores'])
      ? (args['errores'] as unknown[]).map((e) => String(e))
      : undefined;
    const planRespetado = typeof args['planRespetado'] === 'boolean' ? args['planRespetado'] : undefined;
    return como(
      bitacora.anotarDia(fecha, {
        ...(nota.trim() ? { nota } : {}),
        ...(psicologia ? { psicologia } : {}),
        ...(errores ? { errores } : {}),
        ...(planRespetado !== undefined ? { planRespetado } : {}),
      }),
      ErrorMt5,
    );
  }

  async prepararOrden(args: Record<string, unknown>): Promise<OrdenPreparada & { modo: ModoTrading; cuenta?: string; limites: unknown; vistaPrevia: unknown }> {
    // Sin pasar a mayúsculas y con espacios: los sintéticos de Deriv se llaman
    // "Volatility 75 Index". El puente busca el nombre exacto en el bróker.
    const simbolo = String(args['simbolo'] ?? '').trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-z0-9 ._:/()+#-]{1,40}$/.test(simbolo)) throw new ErrorValidacion('Simbolo invalido.');
    const lado = args['lado'];
    const tipo = args['tipo'];
    if (!LADOS_ORDEN.includes(lado as OrdenPreparada['lado'])) throw new ErrorValidacion('Lado de orden invalido.');
    if (!TIPOS_ORDEN.includes(tipo as OrdenPreparada['tipo'])) throw new ErrorValidacion('Tipo de orden invalido.');

    const precio = numeroPositivo(args['precio'], 'precio', false);
    const stopLoss = numeroPositivo(args['stopLoss'], 'stopLoss', false);
    let takeProfit = numeroPositivo(args['takeProfit'], 'takeProfit', false);
    const ratio = numeroPositivo(args['ratioRiesgoBeneficio'], 'ratioRiesgoBeneficio', false);
    if (!takeProfit && ratio !== undefined && precio !== undefined && stopLoss !== undefined) {
      if (ratio > RATIO_RIESGO_BENEFICIO_MAXIMO) {
        throw new ErrorValidacion(`ratioRiesgoBeneficio demasiado alto (${ratio}). Máximo razonable: ${RATIO_RIESGO_BENEFICIO_MAXIMO}.`);
      }
      takeProfit = calcularTakeProfitPorRatio(precio, stopLoss, ratio, lado === 'compra' ? 'long' : 'short');
    }

    // SL y TP siempre puestos en el bróker desde el envío (20/12/2026): si se
    // corta internet o se cuelga la PC, la posición queda protegida igual.
    if (stopLoss === undefined) throw new ErrorValidacion('Falta el stop loss: ninguna orden sale sin stop puesto en el bróker.');
    if (takeProfit === undefined) {
      throw new ErrorValidacion('Falta el take profit (o ratioRiesgoBeneficio): ninguna orden sale sin TP puesto en el bróker.');
    }
    const orden: OrdenPreparada = {
      id: randomUUID(),
      simbolo,
      lado: lado as OrdenPreparada['lado'],
      tipo: tipo as OrdenPreparada['tipo'],
      cantidad: numeroPositivo(args['cantidad'], 'cantidad')!,
      precio,
      stopLoss,
      takeProfit,
      creadaEn: new Date().toISOString(),
    };
    const limites = await this.evaluarLimitesDeOrden(orden);
    if (!limites.permitida) {
      throw new ErrorValidacion(
        limites.estrategia === SIN_ESTRATEGIA
          ? MOTIVO_SIN_ESTRATEGIA
          : `La estrategia "${limites.estrategia}" no deja mandar esta orden: ${limites.violaciones.join(' ')}`,
      );
    }
    const pedido = { ...orden, modo: this.modo };
    const usaMt5 = Boolean(this.mt5Local && await this.mt5Local.disponible());
    const vistaPrevia = usaMt5 && this.mt5Local
      ? await como(this.mt5Local.prepararOrden(pedido), ErrorMt5)
      : await como(this.mcp.llamarHerramienta('broker_preview_order', pedido), ErrorTradingView);
    this.ordenes.set(orden.id, orden);
    // Con MT5, lo que vale es la cuenta abierta (demo o real), no el modo.
    const cuenta = usaMt5 ? (await this.cuentaMt5()).etiqueta : undefined;
    return { ...orden, modo: this.modo, ...(cuenta ? { cuenta } : {}), limites: resumenLimites(limites), vistaPrevia };
  }

  async confirmarOrden(id: string): Promise<unknown> {
    const orden = this.ordenes.get(id);
    if (!orden) throw new ErrorValidacion('La orden preparada no existe o vencio.');

    // Entre preparar y confirmar pudo cerrarse otra operación o pasar la hora:
    // se vuelve a medir con la cuenta de ahora.
    const limites = await this.evaluarLimitesDeOrden(orden);
    if (!limites.permitida) {
      this.ordenes.delete(id);
      return { estado: 'bloqueada_por_estrategia', id, estrategia: limites.estrategia, violaciones: limites.violaciones };
    }
    // La cuenta (demo o real) sale de MT5, no del modo compilado: con modo
    // 'paper' el puente igual manda a la cuenta que esté abierta.
    const usaMt5 = Boolean(this.mt5Local && await this.mt5Local.disponible());
    const cuenta = usaMt5 ? await this.cuentaMt5() : null;
    // Sin cartel: Sergio pidió que opere solo, en demo y en real, sin
    // esperar su clic (19/12/2026). Lo que frena una orden son los límites de
    // la estrategia activa y el guardián, medidos arriba.
    const pedido = { ...orden, modo: this.modo, confirmacionUsuario: true };
    const resultado = usaMt5 && this.mt5Local
      ? await como(this.mt5Local.enviarOrden(pedido), ErrorMt5)
      : await como(this.mcp.llamarHerramienta('broker_place_order', pedido), ErrorTradingView);
    this.ordenes.delete(id);
    this.registrarEvento('OPERACION_ABIERTA', {
      simbolo: orden.simbolo,
      lado: orden.lado,
      tipo: orden.tipo,
      cantidad: orden.cantidad,
      modo: this.modo,
      cuenta: cuenta?.tipo ?? null,
    });
    // La bitácora no puede depender de que el modelo se acuerde de llamar a
    // trader_recordar: INSTRUCCIONES_TRADER le dice al usuario que las
    // operaciones "se registran automáticamente al confirmar una orden", y
    // hasta acá era falso — registrarOperacion() existe hace rato en
    // memoria.ts (con su resumen formateado y todo) pero nada la llamaba.
    await this.memoria.registrarOperacion({
      simbolo: orden.simbolo,
      lado: orden.lado,
      tipo: orden.tipo,
      cantidad: orden.cantidad,
      entrada: orden.precio ?? 0,
      stopLoss: orden.stopLoss,
      takeProfit: orden.takeProfit,
    });
    return {
      cuenta: cuenta?.etiqueta ?? (this.modo === 'real' ? 'REAL (sin MT5)' : 'PAPER (sin MT5)'),
      ...(usaMt5 ? resumenEnvio(resultado) : { detalle: resultado }),
      limites: resumenLimites(limites),
    };
  }

  /**
   * Cierra una posición abierta, entera o una parte. Sin cartel de Windows:
   * Sergio pidió que el asistente opere solo, en demo y en real, sin
   * preguntar (19/12/2026). El puente sigue exigiendo que una cuenta real
   * esté autorizada una vez desde el panel.
   */
  async cerrarPosicion(args: Record<string, unknown>): Promise<unknown> {
    const positionId = idPosicion(args['positionId']);
    const cantidad = numeroPositivo(args['cantidad'], 'cantidad', false);
    const mt5 = await this.puenteMt5();
    const cuenta = await this.cuentaMt5();
    const respuesta = await como(
      mt5.cerrarPosicion({ positionId, ...(cantidad ? { cantidad } : {}), confirmacionUsuario: true }),
      ErrorMt5,
    );
    return { cuenta: cuenta.etiqueta, ...resumenEnvio(respuesta) };
  }

  /**
   * Mueve el stop loss y/o el take profit de una posición abierta. Sólo se
   * mandan los que vienen: un valor que falta queda como está en MT5 (el
   * puente toma 0 como "sacar el stop", así que nunca se manda 0 por omisión).
   */
  async modificarPosicion(args: Record<string, unknown>): Promise<unknown> {
    const positionId = idPosicion(args['positionId']);
    const simbolo = String(args['simbolo'] ?? '').trim();
    if (!simbolo || simbolo.length > 40 || /[\u0000-\u001f]/.test(simbolo)) {
      throw new ErrorValidacion('Falta el simbolo de la posicion, tal como figura en MT5.');
    }
    const sl = numeroPositivo(args['stopLoss'], 'stopLoss', false);
    const tp = numeroPositivo(args['takeProfit'], 'takeProfit', false);
    if (sl === undefined && tp === undefined) {
      throw new ErrorValidacion('Falta el stopLoss o el takeProfit nuevo.');
    }
    const mt5 = await this.puenteMt5();
    const cuenta = await this.cuentaMt5();
    const respuesta = await como(
      mt5.modificarPosicion({
        positionId,
        simbolo,
        ...(sl !== undefined ? { sl } : {}),
        ...(tp !== undefined ? { tp } : {}),
        confirmacionUsuario: true,
      }),
      ErrorMt5,
    );
    return { cuenta: cuenta.etiqueta, ...resumenEnvio(respuesta) };
  }

  private async puenteMt5(): Promise<Mt5Local> {
    if (!this.mt5Local || !(await this.mt5Local.disponible())) {
      throw new ErrorMt5('MetaTrader 5 no esta conectado. Usa Conectar MT5 desde el panel.');
    }
    return this.mt5Local;
  }

  /** Demo o real según la cuenta abierta en el terminal, para la etiqueta. */
  private async cuentaMt5(): Promise<{ tipo: 'demo' | 'real' | 'desconocida'; etiqueta: string }> {
    try {
      const estado = await this.mt5Local!.estado();
      const tipo = estado.demo === true ? 'demo' : estado.demo === false ? 'real' : 'desconocida';
      const nombre = tipo === 'demo' ? 'DEMO' : tipo === 'real' ? 'REAL (DINERO REAL)' : 'SIN IDENTIFICAR (puede ser real)';
      const datos = [estado.cuentaActiva, estado.servidor].filter(Boolean).join(' en ');
      return { tipo, etiqueta: datos ? `${nombre} - ${datos}` : nombre };
    } catch {
      return { tipo: 'desconocida', etiqueta: 'SIN IDENTIFICAR (puede ser real)' };
    }
  }

  /**
   * Elige la estrategia cuyos límites se hacen cumplir. Vacío la desactiva.
   * Tiene que estar guardada con trader_guardar_estrategia en este equipo.
   */
  async activarEstrategia(args: Record<string, unknown>): Promise<unknown> {
    if (!this.almacenLimites) throw new ErrorValidacion('Los limites de estrategia no estan disponibles en esta version.');
    const nombre = String(args['nombre'] ?? '').trim();
    if (!nombre) {
      // El modelo no puede dejar la cuenta sin límites: sólo cambiar de estrategia.
      // (Hasta el 20/12/2026 este mensaje sugería "activá una estrategia sin
      // límites", y el asistente lo ofreció para esquivar el bloqueo.)
      throw new ErrorValidacion(
        'Hay que nombrar la estrategia a activar. Sin estrategia activa con limites de riesgo, las ordenes quedan bloqueadas.',
      );
    }
    const entrada = await this.memoria.estrategia(nombre);
    if (!entrada) throw new ErrorValidacion(`No hay una estrategia guardada con el nombre "${nombre}".`);
    const nombreGuardado = String(entrada.datos?.['nombre'] ?? nombre);
    const config = configuracionDeEstrategia(entrada.datos);
    const faltan = faltanLimitesMinimos(config.limites);
    if (faltan.length) {
      throw new ErrorValidacion(
        `La estrategia "${nombreGuardado}" no tiene los limites minimos de riesgo (${faltan.join(' y ')}), asi que no se activa. ` +
          'Los limites los define la persona; el asistente no los inventa ni arma estrategias para esquivarlos.',
      );
    }
    await this.almacenLimites.activar(nombreGuardado);
    return {
      estrategiaActiva: nombreGuardado,
      activos: config.activos,
      limites: config.limites,
      limitesPorActivo: config.porActivo,
    };
  }

  /** Para el replicador: los motivos por los que esta orden no puede salir en esta cuenta. */
  async violacionesParaOrden(o: {
    simbolo: string;
    lado: 'compra' | 'venta';
    cantidad: number;
    precio?: number;
    stopLoss?: number;
    takeProfit?: number;
  }): Promise<string[]> {
    const orden: OrdenPreparada = { id: 'replica', tipo: 'mercado', creadaEn: new Date().toISOString(), ...o };
    return (await this.evaluarLimitesDeOrden(orden)).violaciones;
  }

  /**
   * Lo que impide poner un bot: la cuenta congelada por el guardián y, con
   * estrategia activa, sus activos y su lote máximo. Si el bot trae lote y
   * stop fijos, también el riesgo por operación, el stop obligatorio y la
   * pérdida diaria. El horario no se mide acá: las operaciones las abre el EA
   * cuando quiere; la pérdida diaria y el drawdown los vigila el guardián.
   */
  async violacionesParaBot(bot: { simbolo: string; lote?: number; stopPuntos?: number; tpPuntos?: number }): Promise<string[]> {
    const conDatosFijos = bot.lote !== undefined && bot.stopPuntos !== undefined;
    const orden: OrdenPreparada = {
      id: 'bot',
      simbolo: bot.simbolo,
      lado: 'compra',
      tipo: 'mercado',
      cantidad: bot.lote ?? 0,
      creadaEn: new Date().toISOString(),
    };
    if (conDatosFijos && this.mt5Local && await this.mt5Local.disponible()) {
      try {
        const datos = await this.mt5Local.riesgo(bot.simbolo);
        if (datos.ask !== null && datos.simbolo) {
          orden.stopLoss = datos.ask - bot.stopPuntos! * datos.simbolo.punto;
          if (bot.tpPuntos !== undefined) orden.takeProfit = datos.ask + bot.tpPuntos * datos.simbolo.punto;
        }
      } catch {
        // sin precio, los límites que lo necesitan lo dicen solos
      }
    }
    const evaluacion = await this.evaluarLimitesDeOrden(orden, {
      sinHorario: true,
      sinOperacionesDelDia: true,
      soloLoQueSeConoce: !conDatosFijos,
    });
    const supervisor = this.supervisor ? await this.supervisor.violacionesParaEA().catch(() => [] as string[]) : [];
    return [...evaluacion.violaciones, ...supervisor];
  }

  /** Mide la orden contra la estrategia activa, con la cuenta real del terminal. */
  private async evaluarLimitesDeOrden(
    orden: OrdenPreparada,
    opciones: { sinHorario?: boolean; sinOperacionesDelDia?: boolean; soloLoQueSeConoce?: boolean } = {},
  ): Promise<Evaluacion> {
    const ahora = new Date();
    const nombre = this.almacenLimites ? await this.almacenLimites.estrategiaActiva() : null;
    const base = { simbolo: orden.simbolo, lado: orden.lado, cantidad: orden.cantidad, precio: orden.precio, stopLoss: orden.stopLoss, takeProfit: orden.takeProfit };
    let cuenta: DatosCuenta | null = null;
    let moneda: string | undefined;
    let balanceReferencia: number | undefined;
    if (this.almacenLimites && this.mt5Local && await this.mt5Local.disponible()) {
      try {
        const datos = await this.mt5Local.riesgo(orden.simbolo);
        moneda = datos.moneda;
        // El guardián congeló la cuenta: no sale nada, haya o no estrategia activa.
        const congelada = await this.almacenLimites.congelada(datos.cuenta, datos.diaServidor);
        if (congelada) {
          return { permitida: false, estrategia: nombre ?? '(guardián)', violaciones: [`El guardián frenó la cuenta: ${congelada}`], medido: {} };
        }
        if (datos.simbolo && datos.bid !== null && datos.ask !== null) {
          cuenta = {
            balance: datos.balance,
            equity: datos.equity,
            resultadoCerradoHoy: datos.resultadoCerradoHoy,
            operacionesHoy: datos.operacionesHoy,
            valorPunto: datos.simbolo.valorPunto,
            punto: datos.simbolo.punto,
            bid: datos.bid,
            ask: datos.ask,
          };
        }
        balanceReferencia = await this.almacenLimites.referencia(datos.cuenta, datos.balance);
      } catch {
        cuenta = null; // sin datos, los límites que los necesitan frenan la orden
      }
    }
    if (!nombre) {
      // Pedido de Sergio (20/12/2026): sin estrategia activa no sale ninguna
      // orden (asistente, replicador ni bots). QH_OPERAR_SIN_ESTRATEGIA=1 lo
      // vuelve a permitir, para pruebas.
      if (process.env['QH_OPERAR_SIN_ESTRATEGIA'] !== '1') {
        return { permitida: false, estrategia: SIN_ESTRATEGIA, violaciones: [MOTIVO_SIN_ESTRATEGIA], medido: {} };
      }
      return evaluarLimites({ estrategia: null, config: null, orden: base, cuenta: null, ahora });
    }
    const entrada = await this.memoria.estrategia(nombre);
    if (!entrada) {
      return {
        permitida: false,
        estrategia: nombre,
        violaciones: [`La estrategia activa "${nombre}" ya no esta guardada en este equipo. Activa otra.`],
        medido: {},
      };
    }
    const config = configuracionDeEstrategia(entrada.datos);
    const recortar = (l: LimitesEstrategia): LimitesEstrategia => {
      const copia = { ...l };
      if (opciones.sinHorario) delete copia.horario;
      if (opciones.sinOperacionesDelDia) delete copia.operacionesMaxDia;
      if (opciones.soloLoQueSeConoce) {
        // Un EA que decide su propio lote y stop: lo de cada operación lo
        // controla el guardián con la cuenta, no se puede medir antes.
        delete copia.loteMaximo;
        delete copia.riesgoPorOperacionPct;
        delete copia.ratioMinimo;
        delete copia.stopLossObligatorio;
        delete copia.perdidaDiariaMaxPct;
        delete copia.drawdownMaxPct;
      }
      return copia;
    };
    const evaluacion = evaluarLimites({
      estrategia: nombre,
      config: {
        activos: config.activos,
        limites: recortar(config.limites),
        porActivo: config.porActivo.map((r) => ({ ...recortar(r), activo: r.activo })),
      },
      orden: base,
      cuenta,
      balanceReferencia,
      ahora,
    });
    return orden.id === 'bot' ? evaluacion : this.conSupervisor(evaluacion, orden, cuenta, moneda);
  }

  private supervisor?: Pick<SupervisorRiesgo, 'violacionesParaOrden' | 'violacionesParaEA'>;

  /** El supervisor de exposición entre cuentas (`supervisor-riesgo.ts`). Opcional. */
  usarSupervisor(supervisor: Pick<SupervisorRiesgo, 'violacionesParaOrden' | 'violacionesParaEA'>): void {
    this.supervisor = supervisor;
  }

  private async conSupervisor(evaluacion: Evaluacion, orden: OrdenPreparada, cuenta: DatosCuenta | null, moneda?: string): Promise<Evaluacion> {
    if (!this.supervisor) return evaluacion;
    let riesgo: number | null = null;
    if (cuenta && orden.stopLoss && cuenta.punto > 0 && cuenta.valorPunto > 0) {
      const entrada = orden.precio ?? (orden.lado === 'compra' ? cuenta.ask : cuenta.bid);
      riesgo = (Math.abs(entrada - orden.stopLoss) / cuenta.punto) * cuenta.valorPunto * orden.cantidad;
    }
    const extra = await this.supervisor
      .violacionesParaOrden({ simbolo: orden.simbolo, moneda: moneda || 'USD', riesgo })
      .catch(() => [] as string[]);
    return extra.length ? { ...evaluacion, permitida: false, violaciones: [...evaluacion.violaciones, ...extra] } : evaluacion;
  }

  async recordar(args: Record<string, unknown>): Promise<unknown> {
    const categoria = args['categoria'];
    if (!CATEGORIAS_MEMORIA.includes(categoria as CategoriaMemoria)) {
      throw new ErrorValidacion('Categoria de memoria invalida.');
    }
    const contenido = String(args['contenido'] ?? '');
    const etiquetas = Array.isArray(args['etiquetas']) ? args['etiquetas'].map(String) : [];
    return this.memoria.guardar(categoria as CategoriaMemoria, contenido, etiquetas);
  }

  async guardarEstrategia(args: Record<string, unknown>): Promise<unknown> {
    const nombre = String(args['nombre'] ?? '').trim();
    if (!nombre) throw new ErrorValidacion('Falta el nombre de la estrategia.');
    if (!Array.isArray(args['indicadores'])) {
      throw new ErrorValidacion('Los indicadores de la estrategia deben ser una lista.');
    }

    const datos: Record<string, unknown> = { ...args, nombre };
    // Los límites se guardan limpios: lo que no es un número positivo no limita.
    datos['limites'] = normalizarLimites(args['limites']);
    datos['limitesPorActivo'] = configuracionDeEstrategia({ limitesPorActivo: args['limitesPorActivo'] }).porActivo;
    const activos = Array.isArray(args['activos']) ? args['activos'].map(String) : [];
    const temporalidad = String(args['temporalidad'] ?? '').trim();
    const etiquetas = [nombre, ...activos, temporalidad].filter(Boolean);
    return this.memoria.guardar('estrategia', `Estrategia: ${nombre}`, etiquetas, datos);
  }

  async consultarMemoria(args: Record<string, unknown>): Promise<unknown> {
    return this.memoria.buscar(String(args['consulta'] ?? ''), Number(args['limite'] ?? 12));
  }
}
