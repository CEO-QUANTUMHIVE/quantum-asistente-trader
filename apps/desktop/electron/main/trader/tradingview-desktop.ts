import { ClienteCdp } from './cdp/cliente.js';
import { ObjetivoCdp } from './cdp/tipos.js';
import { estadoGrafico, estadoMultiTemporalidad, cambiarSimbolo, cambiarTemporalidad, cambiarLayout, cambiarTipoGrafico, rangoVisible, cambiarRangoVisible, irAFecha, informacionSimbolo, buscarSimbolos } from './capacidades/chart.js';
import { ohlcvAcotado, quoteReal, valoresEstudiosActuales } from './capacidades/datos.js';
import { agregarIndicador, configurarIndicador, eliminarIndicador, alternarIndicador } from './capacidades/indicadores.js';
import { leerLineasPine, leerEtiquetasPine, leerTablasPine, leerBoxesPine } from './capacidades/pine-graficos.js';
import { dibujarNivel, dibujarTendencia, dibujarFibonacci, dibujarRectangulo, dibujarLongPosition, dibujarShortPosition, eliminarDibujo, eliminarTodosLosDibujos, leerDibujosConPuntos, dibujarFibonacciPorPrecios, dibujarLineaVertical, dibujarTexto, listarDibujos, obtenerPropiedadesDibujo } from './capacidades/dibujos.js';
import { crearAlerta, eliminarAlertas, listarAlertas, type EliminarAlertasOpciones } from './capacidades/alertas.js';
import { compilarPine, establecerFuentePine, obtenerErroresPine, obtenerFuentePine } from './capacidades/pine.js';
import { alternarAutoplayReplay, avanzarReplay, detenerReplay, estadoReplay, iniciarReplay } from './capacidades/replay.js';
import { operacionesEstrategia, resultadosEstrategia } from './capacidades/strategy-tester.js';
import { paneFocus, paneList, paneSetLayout, paneSetSymbol, watchlistAdd, watchlistAddBulk, watchlistGet, watchlistRemove } from './capacidades/workspace.js';
import { leerWatchlist } from './capacidades/watchlist.js';
import { listarPestanas, cambiarPestana, nuevaPestana, cerrarPestana } from './capacidades/pestanas.js';
import { buscarEnPantalla, clickearEnPantalla } from './capacidades/interfaz.js';

export class TradingViewDesktop {
  private cdpGrafico: ClienteCdp;
  private cdpTabs: ClienteCdp;
  private controlesPantalla: number[] = [];

  constructor(private readonly fetchImpl: typeof fetch = fetch) {
    this.cdpGrafico = new ClienteCdp('grafico', (objetivos) => {
      return objetivos.find((item) => item.type === 'page' && /tradingview\.com\/chart/i.test(item.url ?? ''))
        ?? objetivos.find((item) => item.type === 'page' && /tradingview\.com/i.test(item.url ?? ''))
        ?? null;
    }, fetchImpl);

    this.cdpTabs = new ClienteCdp('tabs', (objetivos) => {
      return objetivos.find((item) => item.type === 'page' && /app[/\\]window[/\\]index\.html/i.test(item.url ?? ''))
        ?? null;
    }, fetchImpl);
  }

  async disponible(): Promise<boolean> {
    return this.cdpGrafico.disponible();
  }
  
  cerrar(): void {
    this.cdpGrafico.cerrar();
    this.cdpTabs.cerrar();
  }

  
  // Para tests
  public async evaluar(expr: string, awaitPromise?: boolean) { 
    const { evaluarEnCliente } = await import('./cdp/evaluacion.js');
    return evaluarEnCliente(this.cdpGrafico, expr, awaitPromise); 
  }
  public async evaluarTabs(expr: string) { 
    const { evaluarEnCliente } = await import('./cdp/evaluacion.js');
    return evaluarEnCliente(this.cdpTabs, expr, false); 
  }
  public async enviar(method: string, params: any) { 
    return this.cdpGrafico.enviar(method, params); 
  }

  // Grafico
  estadoGrafico() { return estadoGrafico((e: string, a?: boolean) => this.evaluar(e, a)); }
  estadoMultiTemporalidad(resoluciones: string[]) { return estadoMultiTemporalidad((e: string, a?: boolean) => this.evaluar(e, a), resoluciones); }
  cambiarSimbolo(simbolo: string) { return cambiarSimbolo((e: string, a?: boolean) => this.evaluar(e, a), simbolo); }
  cambiarTemporalidad(temporalidad: string) { return cambiarTemporalidad((e: string, a?: boolean) => this.evaluar(e, a), temporalidad); }
  cambiarLayout(layout: string) { return cambiarLayout((e: string, a?: boolean) => this.evaluar(e, a), layout); }
  cambiarTipoGrafico(tipo: string | number) { return cambiarTipoGrafico((e: string, a?: boolean) => this.evaluar(e, a), tipo); }
  rangoVisible() { return rangoVisible((e: string, a?: boolean) => this.evaluar(e, a)); }
  cambiarRangoVisible(from: number, to: number) { return cambiarRangoVisible((e: string, a?: boolean) => this.evaluar(e, a), from, to); }
  irAFecha(fecha: string | number) { return irAFecha((e: string, a?: boolean) => this.evaluar(e, a), fecha); }
  informacionSimbolo() { return informacionSimbolo((e: string, a?: boolean) => this.evaluar(e, a)); }
  buscarSimbolos(query: string, tipo?: string) { return buscarSimbolos(this.fetchImpl, query, tipo); }

  // Datos
  ohlcvAcotado(limite: number) { return ohlcvAcotado((e: string, a?: boolean) => this.evaluar(e, a), limite); }
  quoteReal(simbolo?: string) { return quoteReal((e: string, a?: boolean) => this.evaluar(e, a), simbolo); }
  valoresEstudiosActuales() { return valoresEstudiosActuales((e: string, a?: boolean) => this.evaluar(e, a)); }

  // Indicadores
  agregarIndicador(nombre: string) { return agregarIndicador((e: string, a?: boolean) => this.evaluar(e, a), nombre); }
  configurarIndicador(entityId: string, inputs: Record<string, number>) { return configurarIndicador((e: string, a?: boolean) => this.evaluar(e, a), entityId, inputs); }
  eliminarIndicador(entityId?: string, nombre?: string) { return eliminarIndicador((e: string, a?: boolean) => this.evaluar(e, a), entityId, nombre); }
  alternarIndicador(entityId: string, visible: boolean) { return alternarIndicador((e: string, a?: boolean) => this.evaluar(e, a), entityId, visible); }

  // Pine Graficos
  leerLineasPine(filtroEstudio?: string, verbose?: boolean) { return leerLineasPine((e: string, a?: boolean) => this.evaluar(e, a), filtroEstudio, verbose); }
  leerEtiquetasPine(filtroEstudio?: string, maxLabels?: number, verbose?: boolean) { return leerEtiquetasPine((e: string, a?: boolean) => this.evaluar(e, a), filtroEstudio, maxLabels, verbose); }
  leerTablasPine(filtroEstudio?: string) { return leerTablasPine((e: string, a?: boolean) => this.evaluar(e, a), filtroEstudio); }
  leerBoxesPine(filtroEstudio?: string, verbose?: boolean) { return leerBoxesPine((e: string, a?: boolean) => this.evaluar(e, a), filtroEstudio, verbose); }

  // Dibujos
  dibujarNivel(precio: number, etiqueta: string, color: string) { return dibujarNivel((e: string, a?: boolean) => this.evaluar(e, a), precio, etiqueta, color); }
  dibujarTendencia(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string) { return dibujarTendencia((e: string, a?: boolean) => this.evaluar(e, a), desde, hasta, etiqueta, color); }
  dibujarFibonacci(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarFibonacci((e: string, a?: boolean) => this.evaluar(e, a), desde, hasta, etiqueta); }
  dibujarRectangulo(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarRectangulo((e: string, a?: boolean) => this.evaluar(e, a), desde, hasta, etiqueta); }
  dibujarLongPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarLongPosition((e: string, a?: boolean) => this.evaluar(e, a), entrada, sl, tp, etiqueta); }
  dibujarShortPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarShortPosition((e: string, a?: boolean) => this.evaluar(e, a), entrada, sl, tp, etiqueta); }
  dibujarLineaVertical(tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string) { return dibujarLineaVertical((e: string, a?: boolean) => this.evaluar(e, a), tiempo, etiqueta, color); }
  dibujarTexto(tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', texto: string, color: string) { return dibujarTexto((e: string, a?: boolean) => this.evaluar(e, a), tiempo, texto, color); }
  leerDibujosConPuntos() { return leerDibujosConPuntos((e: string, a?: boolean) => this.evaluar(e, a)); }
  dibujarFibonacciPorPrecios(desde: number, hasta: number, etiqueta: string) { return dibujarFibonacciPorPrecios((e: string, a?: boolean) => this.evaluar(e, a), desde, hasta, etiqueta); }
  listarDibujos() { return listarDibujos((e: string, a?: boolean) => this.evaluar(e, a)); }
  obtenerPropiedadesDibujo(entityId: string) { return obtenerPropiedadesDibujo((e: string, a?: boolean) => this.evaluar(e, a), entityId); }
  eliminarDibujo(entityId: string) { return eliminarDibujo((e: string, a?: boolean) => this.evaluar(e, a), entityId); }
  eliminarTodosLosDibujos() { return eliminarTodosLosDibujos((e: string, a?: boolean) => this.evaluar(e, a)); }

  // Alertas
  crearAlerta(condicion: string, precio: number, mensaje: string) { return crearAlerta((e: string, a?: boolean) => this.evaluar(e, a), condicion, precio, mensaje); }
  listarAlertas() { return listarAlertas((e: string, a?: boolean) => this.evaluar(e, a)); }
  eliminarAlertas(opciones: EliminarAlertasOpciones) { return eliminarAlertas((e: string, a?: boolean) => this.evaluar(e, a), opciones); }

  // Editor Pine
  obtenerFuentePine() { return obtenerFuentePine((e: string, a?: boolean) => this.evaluar(e, a)); }
  establecerFuentePine(source: string) { return establecerFuentePine((e: string, a?: boolean) => this.evaluar(e, a), source); }
  obtenerErroresPine() { return obtenerErroresPine((e: string, a?: boolean) => this.evaluar(e, a)); }
  compilarPine() { return compilarPine((e: string, a?: boolean) => this.evaluar(e, a), (metodo, parametros) => this.enviar(metodo, parametros)); }

  // Workspace multipanel y Watchlist verificada
  listarPaneles() { return paneList((e: string, a?: boolean) => this.evaluar(e, a)); }
  establecerLayoutPaneles(layout: string) { return paneSetLayout((e: string, a?: boolean) => this.evaluar(e, a), layout); }
  enfocarPanel(index: number) { return paneFocus((e: string, a?: boolean) => this.evaluar(e, a), index); }
  establecerSimboloPanel(index: number, symbol: string) { return paneSetSymbol((e: string, a?: boolean) => this.evaluar(e, a), index, symbol); }
  obtenerWatchlist() { return watchlistGet((e: string, a?: boolean) => this.evaluar(e, a)); }
  agregarWatchlist(symbol: string) { return watchlistAdd((e: string, a?: boolean) => this.evaluar(e, a), this.cdpGrafico, symbol); }
  agregarWatchlistLote(symbols: string[]) { return watchlistAddBulk((e: string, a?: boolean) => this.evaluar(e, a), this.cdpGrafico, symbols); }
  quitarWatchlist(symbols: string[]) { return watchlistRemove((e: string, a?: boolean) => this.evaluar(e, a), symbols); }

  // Replay visual: deliberadamente no expone buy/sell/close.
  estadoReplay() { return estadoReplay((e: string, a?: boolean) => this.evaluar(e, a)); }
  iniciarReplay(fecha?: string) { return iniciarReplay((e: string, a?: boolean) => this.evaluar(e, a), fecha); }
  avanzarReplay() { return avanzarReplay((e: string, a?: boolean) => this.evaluar(e, a)); }
  alternarAutoplayReplay(demoraMs?: number) { return alternarAutoplayReplay((e: string, a?: boolean) => this.evaluar(e, a), demoraMs); }
  detenerReplay() { return detenerReplay((e: string, a?: boolean) => this.evaluar(e, a)); }

  // Strategy Tester de solo lectura.
  resultadosEstrategia() { return resultadosEstrategia((e: string, a?: boolean) => this.evaluar(e, a)); }
  operacionesEstrategia(maxTrades?: number) { return operacionesEstrategia((e: string, a?: boolean) => this.evaluar(e, a), maxTrades); }

  // Watchlist
  leerWatchlist() { return leerWatchlist(this.cdpGrafico); }

  // Pestanas
  listarPestanas() { return listarPestanas((e: string, a?: boolean) => this.evaluarTabs(e)); }
  cambiarPestana(id: string) { return cambiarPestana((e: string, a?: boolean) => this.evaluarTabs(e), id); }
  nuevaPestana() { return nuevaPestana((e: string) => this.evaluarTabs(e), this.fetchImpl); }
  cerrarPestana(id: string) { return cerrarPestana((e: string, a?: boolean) => this.evaluarTabs(e), id); }

  // Interfaz
  async buscarEnPantalla() { 
      const res = await buscarEnPantalla(this.cdpGrafico); 
      this.controlesPantalla = res.backendNodeIds;
      return { controles: res.controles };
  }
  clickearEnPantalla(control: unknown, confirmado: boolean, textoRespaldo?: string) { return clickearEnPantalla(this.cdpGrafico, this.controlesPantalla, control, confirmado, textoRespaldo); }
}
