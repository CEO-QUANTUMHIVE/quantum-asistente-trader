import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';

export async function dibujarFigura2Puntos(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    shape: string,
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
    overrides: Record<string, unknown> = {}): Promise<unknown> {
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var bars=chart._chartWidget.model().mainSeries().bars();
      if(!bars || typeof bars.lastIndex!=='function') return {success:false,error:'No pude leer las velas del gráfico.'};
      var end=bars.lastIndex();
      var start=Math.max(bars.firstIndex(), end-29);
      var maxTime=null,maxPrice=null,minTime=null,minPrice=null,actualTime=null,actualPrice=null;
      for(var i=start;i<=end;i++){
        var v=bars.valueAt(i);
        if(!v) continue;
        if(maxPrice===null||v[2]>maxPrice){maxPrice=v[2];maxTime=v[0];}
        if(minPrice===null||v[3]<minPrice){minPrice=v[3];minTime=v[0];}
        actualTime=v[0];actualPrice=v[4];
      }
      if(maxPrice===null) return {success:false,error:'No hay velas suficientes para resolver los puntos.'};
      function resolver(tipo){
        if(tipo==='ultimo_maximo') return {time:maxTime,price:maxPrice};
        if(tipo==='ultimo_minimo') return {time:minTime,price:minPrice};
        return {time:actualTime,price:actualPrice};
      }
      var puntoDesde=resolver(${JSON.stringify(desde)});
      var puntoHasta=resolver(${JSON.stringify(hasta)});
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createMultipointShape(
        [puntoDesde,puntoHasta],
        {shape:${JSON.stringify(shape)},text:${JSON.stringify(etiqueta)},overrides:${JSON.stringify(overrides)}}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:true,shape:${JSON.stringify(shape)},desde:puntoDesde,hasta:puntoHasta,entity_id:nuevo?nuevo.id:null};
    })()`, true);
  }

export async function dibujarNivel(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, precio: number, etiqueta: string, color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    const overrides = JSON.stringify({ linecolor: colores[color.toLowerCase()] ?? colores.amarillo, linewidth: 2 });
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:Math.floor(Date.now()/1000),price:${precio}},
        {shape:'horizontal_line',text:${JSON.stringify(etiqueta)},overrides:${overrides}}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:true,shape:'horizontal_line',price:${precio},entity_id:nuevo?nuevo.id:null};
    })()`, true);
  }

export async function dibujarTendencia(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
    color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    return dibujarFigura2Puntos(evaluar, 'trend_line', desde, hasta, etiqueta, {
      linecolor: colores[color.toLowerCase()] ?? colores.amarillo,
      linewidth: 2,
    });
  }

export async function dibujarFibonacci(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string): Promise<unknown> {
    return dibujarFigura2Puntos(evaluar, 'fib_retracement', desde, hasta, etiqueta);
  }

export async function dibujarRectangulo(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string): Promise<unknown> {
    return dibujarFigura2Puntos(evaluar, 'rectangle', desde, hasta, etiqueta);
  }

export async function dibujarLongPosition(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    entrada: number,
    sl: number,
    tp: number,
    etiqueta: string): Promise<unknown> {
    return evaluar(`(async function(){
      var entrada=${entrada},sl=${sl},tp=${tp};
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var model=chart._chartWidget.model();
      var pricescale=model.mainSeries().symbolInfo().pricescale||1;
      var stopLevel=Math.round(Math.abs(entrada-sl)*pricescale);
      var profitLevel=Math.round(Math.abs(tp-entrada)*pricescale);
      if(stopLevel<1) stopLevel=1;
      if(profitLevel<1) profitLevel=1;
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:Math.floor(Date.now()/1000),price:entrada},
        {shape:'long_position',overrides:{
          stopLevel:stopLevel,
          profitLevel:profitLevel,
          text:${JSON.stringify(etiqueta)}
        }}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:true,shape:'long_position',entry:entrada,sl:sl,tp:tp,
        stopLevel:stopLevel,profitLevel:profitLevel,pricescale:pricescale,
        entity_id:nuevo?nuevo.id:null};
    })()`, true);
  }

export async function dibujarShortPosition(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    entrada: number,
    sl: number,
    tp: number,
    etiqueta: string): Promise<unknown> {
    return evaluar(`(async function(){
      var entrada=${entrada},sl=${sl},tp=${tp};
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var model=chart._chartWidget.model();
      var pricescale=model.mainSeries().symbolInfo().pricescale||1;
      var stopLevel=Math.round(Math.abs(sl-entrada)*pricescale);
      var profitLevel=Math.round(Math.abs(entrada-tp)*pricescale);
      if(stopLevel<1) stopLevel=1;
      if(profitLevel<1) profitLevel=1;
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:Math.floor(Date.now()/1000),price:entrada},
        {shape:'short_position',overrides:{
          stopLevel:stopLevel,
          profitLevel:profitLevel,
          text:${JSON.stringify(etiqueta)}
        }}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:true,shape:'short_position',entry:entrada,sl:sl,tp:tp,
        stopLevel:stopLevel,profitLevel:profitLevel,pricescale:pricescale,
        entity_id:nuevo?nuevo.id:null};
    })()`, true);
  }

export async function eliminarDibujo(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var model=chart._chartWidget.model();
      var shapes=chart.getAllShapes();
      for(var i=0;i<shapes.length;i++){
        if(shapes[i].id===${idSeguro}){
          var nombre=shapes[i].name||shapes[i].type||'';
          try{
            chart.removeShape(shapes[i].id);
          }catch(e1){
            try{
              var sources=model.dataSources();
              for(var j=0;j<sources.length;j++){
                var s=sources[j];
                var sid='';
                try{sid=typeof s.id==='function'?s.id():'';}catch(e){}
                if(sid===${idSeguro}){
                  model.removeSource(s);
                  break;
                }
              }
            }catch(e2){
              try{model.removeEntity(${idSeguro});}catch(e3){}
            }
          }
          return {success:true,entity_id:${idSeguro},nombre:nombre,accion:'eliminado'};
        }
      }
      return {success:false,error:'No encontré el dibujo ${entityId.replace(/'/g, '')}.'};
    })()`);
  }

export async function eliminarTodosLosDibujos(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>): Promise<unknown> {
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var antes=chart.getAllShapes().length;
      chart.removeAllShapes();
      return {success:true,eliminados:antes};
    })()`);
  }

