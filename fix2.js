const fs = require('fs');
let txt = fs.readFileSync('apps/desktop/electron/main/trader/tradingview-desktop.ts', 'utf8');

txt = txt.replace(/return estadoGrafico\(this\.cdpGrafico\)/g, 'return estadoGrafico((e, a) => this.evaluar(e, a))');
txt = txt.replace(/return estadoMultiTemporalidad\(this\.cdpGrafico, /g, 'return estadoMultiTemporalidad((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return cambiarSimbolo\(this\.cdpGrafico, /g, 'return cambiarSimbolo((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return cambiarTemporalidad\(this\.cdpGrafico, /g, 'return cambiarTemporalidad((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return cambiarLayout\(this\.cdpGrafico, /g, 'return cambiarLayout((e, a) => this.evaluar(e, a), ');

txt = txt.replace(/return agregarIndicador\(this\.cdpGrafico, /g, 'return agregarIndicador((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return configurarIndicador\(this\.cdpGrafico, /g, 'return configurarIndicador((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return eliminarIndicador\(this\.cdpGrafico, /g, 'return eliminarIndicador((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return alternarIndicador\(this\.cdpGrafico, /g, 'return alternarIndicador((e, a) => this.evaluar(e, a), ');

txt = txt.replace(/return dibujarNivel\(this\.cdpGrafico, /g, 'return dibujarNivel((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return dibujarTendencia\(this\.cdpGrafico, /g, 'return dibujarTendencia((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return dibujarFibonacci\(this\.cdpGrafico, /g, 'return dibujarFibonacci((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return dibujarRectangulo\(this\.cdpGrafico, /g, 'return dibujarRectangulo((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return dibujarLongPosition\(this\.cdpGrafico, /g, 'return dibujarLongPosition((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return dibujarShortPosition\(this\.cdpGrafico, /g, 'return dibujarShortPosition((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return eliminarDibujo\(this\.cdpGrafico, /g, 'return eliminarDibujo((e, a) => this.evaluar(e, a), ');
txt = txt.replace(/return eliminarTodosLosDibujos\(this\.cdpGrafico\)/g, 'return eliminarTodosLosDibujos((e, a) => this.evaluar(e, a))');

txt = txt.replace(/return crearAlerta\(this\.cdpGrafico, /g, 'return crearAlerta((e, a) => this.evaluar(e, a), ');

txt = txt.replace(/return listarPestanas\(this\.cdpTabs\)/g, 'return listarPestanas((e, a) => this.evaluarTabs(e))');
txt = txt.replace(/return cambiarPestana\(this\.cdpTabs, /g, 'return cambiarPestana((e, a) => this.evaluarTabs(e), ');
txt = txt.replace(/return cerrarPestana\(this\.cdpTabs, /g, 'return cerrarPestana((e, a) => this.evaluarTabs(e), ');

const methods = `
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

  // Grafico`;

txt = txt.replace(/\/\/ Grafico/, methods);

fs.writeFileSync('apps/desktop/electron/main/trader/tradingview-desktop.ts', txt);
