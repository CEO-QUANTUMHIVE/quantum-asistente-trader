type Evaluar = (expr: string, awaitPromise?: boolean) => Promise<unknown>;

function numeroFinito(valor: number, nombre: string): number {
  if (!Number.isFinite(valor)) throw new Error(`${nombre} debe ser un número finito.`);
  return valor;
}

export async function estadoGrafico(evaluar: Evaluar): Promise<unknown> {
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var studies=[];
    var studiesPorId={};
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
        for(var bi=start;bi<=end;bi++){
          var v=bars.valueAt(bi);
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

export async function estadoMultiTemporalidad(evaluar: Evaluar, resoluciones: string[]): Promise<unknown> {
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

export async function cambiarSimbolo(evaluar: Evaluar, simbolo: string): Promise<unknown> {
  const seguro = JSON.stringify(simbolo);
  return evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    chart.setSymbol(${seguro},{});
    await new Promise(function(r){setTimeout(r,700);});
    return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
  })()`, true);
}

export async function cambiarTemporalidad(evaluar: Evaluar, temporalidad: string): Promise<unknown> {
  const seguro = JSON.stringify(temporalidad);
  return evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    chart.setResolution(${seguro},{});
    await new Promise(function(r){setTimeout(r,500);});
    return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
  })()`, true);
}

export async function cambiarLayout(evaluar: Evaluar, layout: string): Promise<unknown> {
  const seguro = JSON.stringify(layout);
  return evaluar(`(function(){
    var col=window.TradingViewApi._chartWidgetCollection;
    if(!col||typeof col.setLayout!=='function') return {success:false,error:'No pude acceder a la colección de layouts de TradingView.'};
    col.setLayout(${seguro});
    return {success:true,layout:${seguro}};
  })()`);
}

export async function cambiarTipoGrafico(evaluar: Evaluar, tipo: string | number): Promise<unknown> {
  const tipos: Record<string, number> = {
    Bars: 0, Candles: 1, Line: 2, Area: 3, Renko: 4,
    Kagi: 5, PointAndFigure: 6, LineBreak: 7, HeikinAshi: 8, HollowCandles: 9,
  };
  const numero = typeof tipo === 'string' && tipos[tipo] !== undefined ? tipos[tipo] : Number(tipo);
  if (!Number.isInteger(numero) || numero < 0 || numero > 9) {
    throw new Error(`Tipo de gráfico desconocido: ${tipo}. Usá un nombre válido o un número entre 0 y 9.`);
  }
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    chart.setChartType(${numero});
    return {success:true,chart_type:${JSON.stringify(tipo)},type_num:${numero}};
  })()`);
}

export async function rangoVisible(evaluar: Evaluar): Promise<unknown> {
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    return {success:true,visible_range:chart.getVisibleRange(),bars_range:chart.getVisibleBarsRange()};
  })()`);
}

export async function cambiarRangoVisible(evaluar: Evaluar, from: number, to: number): Promise<unknown> {
  const desde = numeroFinito(from, 'from');
  const hasta = numeroFinito(to, 'to');
  if (desde >= hasta) throw new Error('from debe ser menor que to.');
  return evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var series=chart._chartWidget.model().mainSeries();
    for(var pagina=0;pagina<25;pagina++){
      var barras=series.bars();
      var primera=barras.valueAt(barras.firstIndex());
      var hayMas=true;
      try{hayMas=series.requestMoreDataAvailable();}catch(e){}
      if(!primera||primera[0]==null||primera[0]<=${desde}||!hayMas) break;
      try{series.requestMoreData(1000);}catch(e){}
      await new Promise(function(r){setTimeout(r,1800);});
    }
    var modelo=chart._chartWidget.model();
    var escala=modelo.timeScale();
    var bars=modelo.mainSeries().bars();
    var inicio=bars.firstIndex();
    var fin=bars.lastIndex();
    var desdeIndice=inicio, hastaIndice=fin;
    for(var i=inicio;i<=fin;i++){
      var v=bars.valueAt(i);
      if(v&&v[0]>=${desde}&&desdeIndice===inicio) desdeIndice=i;
      if(v&&v[0]<=${hasta}) hastaIndice=i;
    }
    escala.zoomToBarsRange(desdeIndice,hastaIndice);
    await new Promise(function(r){setTimeout(r,500);});
    var actual={from:0,to:0};
    try{var rango=chart.getVisibleRange();actual={from:rango.from||0,to:rango.to||0};}
    catch(e){actual={from:0,to:0,error:String((e&&e.message)||e)};}
    return {success:true,requested:{from:${desde},to:${hasta}},actual:actual};
  })()`, true);
}

export async function irAFecha(evaluar: Evaluar, fecha: string | number): Promise<unknown> {
  const timestamp = typeof fecha === 'number'
    ? fecha
    : /^\d+$/.test(fecha) ? Number(fecha) : Math.floor(new Date(fecha).getTime() / 1000);
  numeroFinito(timestamp, 'fecha');
  return evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var resolucion=String(chart.resolution());
    var segundos=60;
    if(resolucion==='D'||resolucion==='1D') segundos=86400;
    else if(resolucion==='W'||resolucion==='1W') segundos=604800;
    else if(resolucion==='M'||resolucion==='1M') segundos=2592000;
    else {var minutos=parseInt(resolucion,10);if(!isNaN(minutos)) segundos=minutos*60;}
    var margen=25*segundos;
    var from=${timestamp}-margen,to=${timestamp}+margen;
    var modelo=chart._chartWidget.model();
    var bars=modelo.mainSeries().bars();
    var inicio=bars.firstIndex(),fin=bars.lastIndex(),desdeIndice=inicio,hastaIndice=fin;
    for(var i=inicio;i<=fin;i++){
      var v=bars.valueAt(i);
      if(v&&v[0]>=from&&desdeIndice===inicio) desdeIndice=i;
      if(v&&v[0]<=to) hastaIndice=i;
    }
    modelo.timeScale().zoomToBarsRange(desdeIndice,hastaIndice);
    await new Promise(function(r){setTimeout(r,500);});
    return {success:true,centered_on:${timestamp},resolution:resolucion,window:{from:from,to:to}};
  })()`, true);
}

export async function informacionSimbolo(evaluar: Evaluar): Promise<unknown> {
  return evaluar(`(function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    var info=chart.symbolExt();
    return {success:true,symbol:info.symbol,full_name:info.full_name,exchange:info.exchange,
      description:info.description,type:info.type,pro_name:info.pro_name,typespecs:info.typespecs,
      resolution:chart.resolution(),chart_type:chart.chartType()};
  })()`);
}

export async function buscarSimbolos(fetchImpl: typeof fetch, query: string, tipo?: string): Promise<unknown> {
  const params = new URLSearchParams({
    text: query,
    hl: '1',
    exchange: '',
    lang: 'en',
    search_type: tipo ?? '',
    domain: 'production',
  });
  const respuesta = await fetchImpl(`https://symbol-search.tradingview.com/symbol_search/v3/?${params}`, {
    headers: { Origin: 'https://www.tradingview.com', Referer: 'https://www.tradingview.com/' },
  });
  if (!respuesta.ok) throw new Error(`La búsqueda de símbolos devolvió HTTP ${respuesta.status}.`);
  const payload = await respuesta.json() as { symbols?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  const entradas = Array.isArray(payload) ? payload : payload.symbols ?? [];
  const limpiar = (valor: unknown) => String(valor ?? '').replace(/<\/?em>/g, '');
  const resultados = entradas.slice(0, 15).map((item) => {
    const symbol = limpiar(item.symbol);
    const exchange = limpiar(item.exchange ?? item.prefix);
    return {
      symbol,
      description: limpiar(item.description),
      exchange,
      type: limpiar(item.type),
      full_name: exchange ? `${exchange}:${symbol}` : symbol,
    };
  });
  return { success: true, query, source: 'rest_api', results: resultados, count: resultados.length };
}
