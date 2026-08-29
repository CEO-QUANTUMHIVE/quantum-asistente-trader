import { ClienteCdp } from './cdp/cliente.js';
import { ObjetivoCdp } from './cdp/tipos.js';
import { estadoGrafico, estadoMultiTemporalidad, cambiarSimbolo, cambiarTemporalidad, cambiarLayout } from './capacidades/grafico.js';
import { agregarIndicador, configurarIndicador, eliminarIndicador, alternarIndicador } from './capacidades/indicadores.js';
import { dibujarNivel, dibujarTendencia, dibujarFibonacci, dibujarRectangulo, dibujarLongPosition, dibujarShortPosition, eliminarDibujo, eliminarTodosLosDibujos, dibujarLineaVertical, dibujarTexto, listarDibujos, obtenerPropiedadesDibujo } from './capacidades/dibujos.js';
import { crearAlerta } from './capacidades/alertas.js';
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
  estadoGrafico() { return estadoGrafico((e, a) => this.evaluar(e, a)); }
  estadoMultiTemporalidad(resoluciones: string[]) { return estadoMultiTemporalidad((e, a) => this.evaluar(e, a), resoluciones); }
  cambiarSimbolo(simbolo: string) { return cambiarSimbolo((e, a) => this.evaluar(e, a), simbolo); }
  cambiarTemporalidad(temporalidad: string) { return cambiarTemporalidad((e, a) => this.evaluar(e, a), temporalidad); }
  cambiarLayout(layout: string) { return cambiarLayout((e, a) => this.evaluar(e, a), layout); }

  // Indicadores
  agregarIndicador(nombre: string) { return agregarIndicador((e, a) => this.evaluar(e, a), nombre); }
  configurarIndicador(entityId: string, inputs: Record<string, number>) { return configurarIndicador((e, a) => this.evaluar(e, a), entityId, inputs); }
  eliminarIndicador(entityId?: string, nombre?: string) { return eliminarIndicador((e, a) => this.evaluar(e, a), entityId, nombre); }
  alternarIndicador(entityId: string, visible: boolean) { return alternarIndicador((e, a) => this.evaluar(e, a), entityId, visible); }

  // Dibujos
  dibujarNivel(precio: number, etiqueta: string, color: string) { return dibujarNivel((e, a) => this.evaluar(e, a), precio, etiqueta, color); }
  dibujarTendencia(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string) { return dibujarTendencia((e, a) => this.evaluar(e, a), desde, hasta, etiqueta, color); }
  dibujarFibonacci(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarFibonacci((e, a) => this.evaluar(e, a), desde, hasta, etiqueta); }
  dibujarRectangulo(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarRectangulo((e, a) => this.evaluar(e, a), desde, hasta, etiqueta); }
  dibujarLongPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarLongPosition((e, a) => this.evaluar(e, a), entrada, sl, tp, etiqueta); }
  dibujarShortPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarShortPosition((e, a) => this.evaluar(e, a), entrada, sl, tp, etiqueta); }
  dibujarLineaVertical(tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string) { return dibujarLineaVertical((e, a) => this.evaluar(e, a), tiempo, etiqueta, color); }
  dibujarTexto(tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', texto: string, color: string) { return dibujarTexto((e, a) => this.evaluar(e, a), tiempo, texto, color); }
  listarDibujos() { return listarDibujos((e, a) => this.evaluar(e, a)); }
  obtenerPropiedadesDibujo(entityId: string) { return obtenerPropiedadesDibujo((e, a) => this.evaluar(e, a), entityId); }
  eliminarDibujo(entityId: string) { return eliminarDibujo((e, a) => this.evaluar(e, a), entityId); }
  eliminarTodosLosDibujos() { return eliminarTodosLosDibujos((e, a) => this.evaluar(e, a)); }

  // Alertas
  crearAlerta(condicion: string, precio: number, mensaje: string) { return crearAlerta((e, a) => this.evaluar(e, a), condicion, precio, mensaje); }

  // Watchlist
  leerWatchlist() { return leerWatchlist(this.cdpGrafico); }

  // Pestanas
  listarPestanas() { return listarPestanas((e, a) => this.evaluarTabs(e)); }
  cambiarPestana(id: string) { return cambiarPestana((e, a) => this.evaluarTabs(e), id); }
  nuevaPestana() { return nuevaPestana(this.cdpTabs, this.fetchImpl); }
  cerrarPestana(id: string) { return cerrarPestana((e, a) => this.evaluarTabs(e), id); }

  // Interfaz
  async buscarEnPantalla() { 
      const res = await buscarEnPantalla(this.cdpGrafico); 
      this.controlesPantalla = res.backendNodeIds;
      return { controles: res.controles };
  }
  clickearEnPantalla(control: unknown, confirmado: boolean, textoRespaldo?: string) { return clickearEnPantalla(this.cdpGrafico, this.controlesPantalla, control, confirmado, textoRespaldo); }
}
