import { ClienteCdp } from './cdp/cliente.js';
import { ObjetivoCdp } from './cdp/tipos.js';
import { estadoGrafico, estadoMultiTemporalidad, cambiarSimbolo, cambiarTemporalidad, cambiarLayout } from './capacidades/grafico.js';
import { agregarIndicador, configurarIndicador, eliminarIndicador, alternarIndicador } from './capacidades/indicadores.js';
import { dibujarNivel, dibujarTendencia, dibujarFibonacci, dibujarRectangulo, dibujarLongPosition, dibujarShortPosition, eliminarDibujo, eliminarTodosLosDibujos } from './capacidades/dibujos.js';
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

  // Grafico
  estadoGrafico() { return estadoGrafico(this.cdpGrafico); }
  estadoMultiTemporalidad(resoluciones: string[]) { return estadoMultiTemporalidad(this.cdpGrafico, resoluciones); }
  cambiarSimbolo(simbolo: string) { return cambiarSimbolo(this.cdpGrafico, simbolo); }
  cambiarTemporalidad(temporalidad: string) { return cambiarTemporalidad(this.cdpGrafico, temporalidad); }
  cambiarLayout(layout: string) { return cambiarLayout(this.cdpGrafico, layout); }

  // Indicadores
  agregarIndicador(nombre: string) { return agregarIndicador(this.cdpGrafico, nombre); }
  configurarIndicador(entityId: string, inputs: Record<string, number>) { return configurarIndicador(this.cdpGrafico, entityId, inputs); }
  eliminarIndicador(entityId?: string, nombre?: string) { return eliminarIndicador(this.cdpGrafico, entityId, nombre); }
  alternarIndicador(entityId: string, visible: boolean) { return alternarIndicador(this.cdpGrafico, entityId, visible); }

  // Dibujos
  dibujarNivel(precio: number, etiqueta: string, color: string) { return dibujarNivel(this.cdpGrafico, precio, etiqueta, color); }
  dibujarTendencia(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string) { return dibujarTendencia(this.cdpGrafico, desde, hasta, etiqueta, color); }
  dibujarFibonacci(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarFibonacci(this.cdpGrafico, desde, hasta, etiqueta); }
  dibujarRectangulo(desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string) { return dibujarRectangulo(this.cdpGrafico, desde, hasta, etiqueta); }
  dibujarLongPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarLongPosition(this.cdpGrafico, entrada, sl, tp, etiqueta); }
  dibujarShortPosition(entrada: number, sl: number, tp: number, etiqueta: string) { return dibujarShortPosition(this.cdpGrafico, entrada, sl, tp, etiqueta); }
  eliminarDibujo(entityId: string) { return eliminarDibujo(this.cdpGrafico, entityId); }
  eliminarTodosLosDibujos() { return eliminarTodosLosDibujos(this.cdpGrafico); }

  // Alertas
  crearAlerta(condicion: string, precio: number, mensaje: string) { return crearAlerta(this.cdpGrafico, condicion, precio, mensaje); }

  // Watchlist
  leerWatchlist() { return leerWatchlist(this.cdpGrafico); }

  // Pestanas
  listarPestanas() { return listarPestanas(this.cdpTabs); }
  cambiarPestana(id: string) { return cambiarPestana(this.cdpTabs, id); }
  nuevaPestana() { return nuevaPestana(this.cdpTabs, this.fetchImpl); }
  cerrarPestana(id: string) { return cerrarPestana(this.cdpTabs, id); }

  // Interfaz
  async buscarEnPantalla() { 
      const res = await buscarEnPantalla(this.cdpGrafico); 
      this.controlesPantalla = res.backendNodeIds;
      return { controles: res.controles };
  }
  clickearEnPantalla(control: unknown, confirmado: boolean, textoRespaldo?: string) { return clickearEnPantalla(this.cdpGrafico, this.controlesPantalla, control, confirmado, textoRespaldo); }
}
