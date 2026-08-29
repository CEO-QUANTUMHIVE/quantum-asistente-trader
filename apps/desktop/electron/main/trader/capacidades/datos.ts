type Evaluar = (expr: string, awaitPromise?: boolean) => Promise<unknown>;

const MAX_BARRAS = 500;
let colaQuotes: Promise<void> = Promise.resolve();

export async function ohlcvAcotado(evaluar: Evaluar, limite: number): Promise<unknown> {
  if (!Number.isInteger(limite) || limite < 1 || limite > MAX_BARRAS) {
    throw new Error(`La cantidad de velas debe ser un entero entre 1 y ${MAX_BARRAS}.`);
  }
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var bars=chart._chartWidget.model().mainSeries().bars();
    if(!bars||typeof bars.lastIndex!=='function') return {success:false,error:'Las velas todavía no están disponibles.'};
    var resultado=[];
    var fin=bars.lastIndex();
    var inicio=Math.max(bars.firstIndex(),fin-${limite}+1);
    for(var i=inicio;i<=fin;i++){
      var v=bars.valueAt(i);
      if(v) resultado.push({time:v[0],open:v[1],high:v[2],low:v[3],close:v[4],volume:v[5]||0});
    }
    if(resultado.length===0) return {success:false,error:'No se pudo extraer OHLCV; el gráfico puede seguir cargando.'};
    return {success:true,bar_count:resultado.length,total_available:bars.size(),source:'direct_bars',bars:resultado};
  })()`);
}

async function ejecutarQuote(evaluar: Evaluar, simbolo?: string): Promise<unknown> {
  const pedido = simbolo?.trim() ? JSON.stringify(simbolo.trim()) : 'null';
  return evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var pedido=${pedido};
    var original=null;
    var restaurar=false;
    if(pedido){
      try{original=chart.symbol();}catch(e){}
      var desnudo=function(s){return String(s||'').split(':').pop().toUpperCase();};
      if(desnudo(original)!==desnudo(pedido)){
        restaurar=true;
        chart.setSymbol(pedido,{});
        await new Promise(function(r){setTimeout(r,500);});
      }
    }
    try{
      var symbol='';
      try{symbol=chart.symbol();}catch(e){}
      var ext={};
      try{ext=chart.symbolExt()||{};}catch(e){}
      var bars=chart._chartWidget.model().mainSeries().bars();
      var quote={symbol:symbol||ext.symbol||''};
      if(bars&&typeof bars.lastIndex==='function'){
        var ultima=bars.valueAt(bars.lastIndex());
        if(ultima){
          quote.time=ultima[0];quote.open=ultima[1];quote.high=ultima[2];
          quote.low=ultima[3];quote.close=ultima[4];quote.last=ultima[4];quote.volume=ultima[5]||0;
        }
      }
      if(ext.description) quote.description=ext.description;
      if(ext.exchange) quote.exchange=ext.exchange;
      if(ext.type) quote.type=ext.type;
      if(quote.last==null&&quote.close==null) return {success:false,error:'La cotización todavía no está disponible.',quote:quote};
      return {success:true,quote:quote};
    } finally {
      if(restaurar&&original){
        try{
          chart.setSymbol(original,{});
          await new Promise(function(r){setTimeout(r,500);});
        }catch(e){}
      }
    }
  })()`, true);
}

export async function quoteReal(evaluar: Evaluar, simbolo?: string): Promise<unknown> {
  const ejecucion = colaQuotes.then(() => ejecutarQuote(evaluar, simbolo));
  colaQuotes = ejecucion.then(() => undefined, () => undefined);
  return ejecucion;
}

export async function valoresEstudiosActuales(evaluar: Evaluar): Promise<unknown> {
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var sources=chart.model().model().dataSources();
    var resultados=[];
    for(var si=0;si<sources.length;si++){
      var s=sources[si];
      if(!s.metaInfo) continue;
      try{
        var meta=s.metaInfo();
        var nombre=meta.description||meta.shortDescription||'';
        if(!nombre) continue;
        var valores={};
        try{
          var vista=s.dataWindowView();
          var items=vista?vista.items():null;
          if(items) for(var i=0;i<items.length;i++){
            var item=items[i];
            if(item._value&&item._value!=='∅'&&item._title) valores[item._title]=item._value;
          }
        }catch(e){}
        var id=null;try{id=s.id?s.id():null;}catch(e){}
        var inputs=null;try{var raw=s.inputs?s.inputs():null;if(raw&&Object.keys(raw).length) inputs=raw;}catch(e){}
        if(Object.keys(valores).length>0) resultados.push({id:id,name:nombre,inputs:inputs,values:valores});
      }catch(e){}
    }
    return {success:true,study_count:resultados.length,studies:resultados};
  })()`);
}
