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
      var ok=Boolean(nuevo);
      return {success:ok,verified:ok,shape:${JSON.stringify(shape)},desde:puntoDesde,hasta:puntoHasta,entity_id:nuevo?nuevo.id:null,error:ok?null:'La forma no se llegó a crear en el gráfico.'};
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
      var ok=Boolean(nuevo);
      return {success:ok,verified:ok,shape:'horizontal_line',price:${precio},entity_id:nuevo?nuevo.id:null,error:ok?null:'La forma no se llegó a crear en el gráfico.'};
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
      var ok=Boolean(nuevo);
      return {success:ok,verified:ok,shape:'long_position',entry:entrada,sl:sl,tp:tp,
        stopLevel:stopLevel,profitLevel:profitLevel,pricescale:pricescale,
        entity_id:nuevo?nuevo.id:null,error:ok?null:'La forma no se llegó a crear en el gráfico.'};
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
      var ok=Boolean(nuevo);
      return {success:ok,verified:ok,shape:'short_position',entry:entrada,sl:sl,tp:tp,
        stopLevel:stopLevel,profitLevel:profitLevel,pricescale:pricescale,
        entity_id:nuevo?nuevo.id:null,error:ok?null:'La forma no se llegó a crear en el gráfico.'};
    })()`, true);
  }

export async function eliminarDibujo(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var model=chart._chartWidget.model();
      var shapes=chart.getAllShapes();
      var found=false;
      var nombre='';
      for(var i=0;i<shapes.length;i++){
        if(shapes[i].id===${idSeguro}){
          found=true;
          nombre=shapes[i].name||shapes[i].type||'';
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
          break;
        }
      }
      if(!found) return {success:false,error:'No encontré el dibujo ' + ${idSeguro} + '.'};
      
      var afterShapes=chart.getAllShapes();
      var stillExists = false;
      for (var k=0; k<afterShapes.length; k++) {
        if (afterShapes[k].id===${idSeguro}) stillExists=true;
      }
      if (stillExists) return {success:false,error:'No se pudo eliminar el dibujo ' + ${idSeguro} + '.'};
      
      return {success:true,verificado:true,entity_id:${idSeguro},nombre:nombre,accion:'eliminado'};
    })()`);
}

export async function eliminarTodosLosDibujos(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>): Promise<unknown> {
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var shapes=chart.getAllShapes();
      var eliminados=0;
      var protegidos=[];
      for(var i=0;i<shapes.length;i++){
        var type=shapes[i].name||shapes[i].type;
        if(type==='fib_retracement' || type==='long_position' || type==='short_position'){
          protegidos.push(shapes[i].id);
          continue;
        }
        try { chart.removeShape(shapes[i].id); } catch(e) {}
      }
      var restantes=chart.getAllShapes();
      for(var j=0;j<shapes.length;j++){
        if(protegidos.indexOf(shapes[j].id)!==-1) continue;
        var sigue=restantes.some(function(s){return s.id===shapes[j].id;});
        if(!sigue) eliminados++;
      }
      return {success:true,verificado:true,eliminados:eliminados,protegidos:protegidos.length};
    })()`);
}

export async function dibujarLineaVertical(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', etiqueta: string, color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    const overrides = JSON.stringify({ linecolor: colores[color.toLowerCase()] ?? colores.amarillo, linewidth: 2 });
    const tiempoSeguro = JSON.stringify(tiempo);
    const etiquetaSegura = JSON.stringify(etiqueta);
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
      if(maxPrice===null) return {success:false,error:'No hay velas suficientes.'};
      var t;
      if(${tiempoSeguro}==='ultimo_maximo') t=maxTime;
      else if(${tiempoSeguro}==='ultimo_minimo') t=minTime;
      else t=actualTime;
      
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:t},
        {shape:'vertical_line',text:${etiquetaSegura},overrides:${overrides}}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:Boolean(nuevo),verified:Boolean(nuevo),shape:'vertical_line',time:t,entity_id:nuevo?nuevo.id:null};
    })()`, true);
}

export async function dibujarTexto(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, 
    tiempo: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual', 
    texto: string, 
    color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    const overrides = JSON.stringify({ color: colores[color.toLowerCase()] ?? colores.amarillo, fontsize: 14 });
    const tiempoSeguro = JSON.stringify(tiempo);
    const textoSeguro = JSON.stringify(texto);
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
      if(maxPrice===null) return {success:false,error:'No hay velas suficientes.'};
      var t, p;
      if(${tiempoSeguro}==='ultimo_maximo') {t=maxTime; p=maxPrice;}
      else if(${tiempoSeguro}==='ultimo_minimo') {t=minTime; p=minPrice;}
      else {t=actualTime; p=actualPrice;}
      
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:t, price:p},
        {shape:'text',text:${textoSeguro},overrides:${overrides}}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:Boolean(nuevo),verified:Boolean(nuevo),shape:'text',time:t,price:p,entity_id:nuevo?nuevo.id:null};
    })()`, true);
}

export async function listarDibujos(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>): Promise<unknown> {
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var shapes=chart.getAllShapes();
      var res = [];
      for (var i=0; i<shapes.length; i++){
         res.push({
           id: shapes[i].id,
           type: shapes[i].name || shapes[i].type,
           text: (shapes[i].properties && shapes[i].properties.text) ? (typeof shapes[i].properties.text.value === 'function' ? shapes[i].properties.text.value() : shapes[i].properties.text) : ''
         });
      }
      return {success:true, dibujos:res};
    })()`);
}

export async function obtenerPropiedadesDibujo(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var shapes=chart.getAllShapes();
      for (var i=0; i<shapes.length; i++){
         if (shapes[i].id === ${idSeguro}) {
             var type = shapes[i].name || shapes[i].type;
             var props = {};
             try {
                if (shapes[i].properties && shapes[i].properties.state) {
                   props = shapes[i].properties.state();
                }
             } catch(e) {}
             return {success:true, id: shapes[i].id, type: type, props: props};
         }
      }
      return {success:false, error:'No encontré el dibujo ' + ${idSeguro} + '.'};
    })()`);
}

/**
 * Los dibujos del gráfico con sus puntos reales (precio y hora de cada punta).
 * `listarDibujos` sólo daba id y tipo: el asistente no podía decir "dibujaste
 * un Fibonacci de 44.120 a 44.380" (prueba de la 0.7.2, 21/12/2026).
 */
export async function leerDibujosConPuntos(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>): Promise<unknown> {
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var shapes=chart.getAllShapes();
      var res=[];
      for (var i=0; i<shapes.length && i<40; i++){
        var s=shapes[i];
        var puntos=[];
        var texto='';
        try {
          var api=chart.getShapeById(s.id);
          var pts=api && typeof api.getPoints==='function' ? api.getPoints() : [];
          for (var j=0; j<pts.length && j<6; j++){
            if (pts[j] && typeof pts[j].price==='number') puntos.push({time:pts[j].time, price:pts[j].price});
          }
          var props=api && typeof api.getProperties==='function' ? api.getProperties() : null;
          if (props && props.text) texto=String(props.text).slice(0,60);
        } catch(e) {}
        res.push({id:s.id, type:s.name||s.type||'', text:texto, puntos:puntos});
      }
      return {success:true, total:shapes.length, dibujos:res};
    })()`);
}

/**
 * Fibonacci entre dos precios exactos (los de un swing que calculó el motor).
 * La hora de cada punta sale de la vela más reciente cuyo máximo o mínimo es
 * ese precio: no se inventa ninguna fecha. Antes sólo se podía tirar entre el
 * máximo y el mínimo de las últimas 30 velas, y el 50 % salía de cualquier lado.
 */
export async function dibujarFibonacciPorPrecios(
    evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>,
    desdePrecio: number,
    hastaPrecio: number,
    etiqueta: string): Promise<unknown> {
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var bars=chart._chartWidget.model().mainSeries().bars();
      if(!bars || typeof bars.lastIndex!=='function') return {success:false,error:'No pude leer las velas del gráfico.'};
      var fin=bars.lastIndex();
      var inicio=Math.max(bars.firstIndex(), fin-499);
      function buscar(precio){
        var tol=Math.max(Math.abs(precio)*1e-7, 1e-9);
        for(var i=fin;i>=inicio;i--){
          var v=bars.valueAt(i);
          if(!v) continue;
          if(Math.abs(v[2]-precio)<=tol || Math.abs(v[3]-precio)<=tol) return {time:v[0],price:precio};
        }
        return null;
      }
      var a=buscar(${Number(desdePrecio)});
      var b=buscar(${Number(hastaPrecio)});
      if(!a||!b) return {success:false,error:'No encontré en las últimas 500 velas una con ese máximo o mínimo. Usá los precios de trader_estructura_precio sin redondear.'};
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createMultipointShape([a,b],{shape:'fib_retracement',text:${JSON.stringify(etiqueta)}});
      var nuevo=chart.getAllShapes().find(function(s){return before.indexOf(s.id)===-1;});
      var ok=Boolean(nuevo);
      return {success:ok,verified:ok,shape:'fib_retracement',desde:a,hasta:b,cincuenta:(a.price+b.price)/2,entity_id:nuevo?nuevo.id:null,error:ok?null:'La forma no se llegó a crear en el gráfico.'};
    })()`, true);
}
