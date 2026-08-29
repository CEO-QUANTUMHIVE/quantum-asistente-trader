import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';

export async function estadoGrafico(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>): Promise<unknown> {
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var studies=[];
      var studiesPorId={};
      // getAllStudies() incluye también indicadores que sólo dibujan
      // fondos, líneas o sesiones y no publican valores en Data Window.
      // Si armamos la lista únicamente desde dataSources(), esos estudios
      // desaparecen y el agente cree que el gráfico está vacío.
      try {
        var allStudies=chart.getAllStudies();
        for(var ai=0;ai<allStudies.length;ai++){
          var base=allStudies[ai];
          var registro={id:base.id,name:base.name||base.title||'unknown'};
          studies.push(registro);
          studiesPorId[base.id]=registro;
        }
      } catch(e) {}
      try {
        var sources=chart._chartWidget.model().model().dataSources();
        for (var si=0; si<sources.length; si++) {
          var s=sources[si];
          if (!s.metaInfo) continue;
          try {
            var meta=s.metaInfo();
            var name=meta.description||meta.shortDescription||'';
            if (!name) continue;
            var valores={};
            try {
              var dwv=s.dataWindowView();
              var items=dwv?dwv.items():null;
              if (items) for (var i=0;i<items.length;i++){
                var item=items[i];
                if (item._value && item._value!=='∅' && item._title) valores[item._title]=item._value;
              }
            } catch(e) {}
            var id=null; try { id=s.id?s.id():null; } catch(e) {}
            if (Object.keys(valores).length>0) {
              if(id && studiesPorId[id]) studiesPorId[id].valores=valores;
              else studies.push({id:id,name:name,valores:valores});
            }
          } catch(e) {}
        }
      } catch(e) {}
      var precio=null;
      try {
        var bars=chart._chartWidget.model().mainSeries().bars();
        if(bars && typeof bars.lastIndex==='function'){
          var end=bars.lastIndex();
          var start=Math.max(bars.firstIndex(), end-29);
          var maximo=null, minimo=null, ultimo=null, apertura=null, cuenta=0;
          for(var i=start;i<=end;i++){
            var v=bars.valueAt(i);
            if(!v) continue;
            if(apertura===null) apertura=v[1];
            if(maximo===null||v[2]>maximo) maximo=v[2];
            if(minimo===null||v[3]<minimo) minimo=v[3];
            ultimo=v[4];
            cuenta++;
          }
          if(cuenta>0) precio={ultimo:ultimo,maximo:maximo,minimo:minimo,apertura:apertura,barras:cuenta};
        }
      } catch(e) {}
      return {success:true,symbol:chart.symbol(),resolution:chart.resolution(),chartType:chart.chartType(),studies:studies,precio:precio};
    })()`);
  }

export async function estadoMultiTemporalidad(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, resoluciones: string[]): Promise<unknown> {
    const lista = JSON.stringify(resoluciones.slice(0, 5));
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var original=chart.resolution();
      var resoluciones=${lista};
      var resultados=[];
      for (var i=0;i<resoluciones.length;i++){
        var r=resoluciones[i];
        try {
          chart.setResolution(r,{});
          await new Promise(function(res){setTimeout(res,700);});
          var precio=null;
          var bars=chart._chartWidget.model().mainSeries().bars();
          if(bars && typeof bars.lastIndex==='function'){
            var end=bars.lastIndex();
            var start=Math.max(bars.firstIndex(), end-29);
            var maximo=null,minimo=null,ultimo=null,apertura=null,cuenta=0;
            for(var j=start;j<=end;j++){
              var v=bars.valueAt(j);
              if(!v) continue;
              if(apertura===null) apertura=v[1];
              if(maximo===null||v[2]>maximo) maximo=v[2];
              if(minimo===null||v[3]<minimo) minimo=v[3];
              ultimo=v[4];
              cuenta++;
            }
            if(cuenta>0) precio={ultimo:ultimo,maximo:maximo,minimo:minimo,apertura:apertura,barras:cuenta};
          }
          resultados.push({resolucion:r,precio:precio});
        } catch(e) {
          resultados.push({resolucion:r,error:String((e&&e.message)||e)});
        }
      }
      chart.setResolution(original,{});
      await new Promise(function(res){setTimeout(res,500);});
      return {success:true,symbol:chart.symbol(),resolucionOriginal:original,resultados:resultados};
    })()`, true);
  }

export async function cambiarSimbolo(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, simbolo: string): Promise<unknown> {
    const seguro = JSON.stringify(simbolo);
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      chart.setSymbol(${seguro},{});
      await new Promise(function(r){setTimeout(r,700);});
      return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
    })()`, true);
  }

export async function cambiarTemporalidad(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, temporalidad: string): Promise<unknown> {
    const seguro = JSON.stringify(temporalidad);
    return evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      chart.setResolution(${seguro},{});
      await new Promise(function(r){setTimeout(r,500);});
      return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
    })()`, true);
  }

export async function cambiarLayout(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, layout: string): Promise<unknown> {
    const seguro = JSON.stringify(layout);
    return evaluar(`(function(){
      var col=window.TradingViewApi._chartWidgetCollection;
      if(!col||typeof col.setLayout!=='function') return {success:false,error:'No pude acceder a la colección de layouts de TradingView.'};
      col.setLayout(${seguro});
      return {success:true,layout:${seguro}};
    })()`);
  }

