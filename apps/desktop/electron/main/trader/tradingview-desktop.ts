import WebSocket from 'ws';

type ObjetivoCdp = {
  type?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
};

type RespuestaCdp = {
  id?: number;
  result?: { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
  error?: { message?: string };
};

/** Control local acotado de TradingView Desktop. No lee credenciales. */
export class TradingViewDesktop {
  private socket: WebSocket | null = null;
  private secuencia = 0;
  private readonly pendientes = new Map<number, { resolver: (valor: unknown) => void; rechazar: (error: Error) => void }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async disponible(): Promise<boolean> {
    try {
      return Boolean(await this.objetivo());
    } catch {
      return false;
    }
  }

  /**
   * `chart._chartWidget.model()` es la misma cadena de objetos que ya usa
   * `crearAlerta()`, sólo un nivel más adentro. Técnica verificada en vivo
   * contra una copia local real de TradingView Desktop (mismo patrón que
   * usan proyectos de código abierto de lectura de datos por CDP).
   *
   * Sin esto, `trader_estado_grafico` prometía "velas, indicadores... y
   * precio actual" en su propia descripción para el modelo pero nunca los
   * devolvía: sólo id/nombre de los indicadores, sin su valor actual, y
   * ningún dato de precio. El asistente conectaba bien al gráfico y no podía
   * decir qué marcaba el RSI ni dar máximo/mínimo.
   */
  async estadoGrafico(): Promise<unknown> {
    return this.evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var studies=[];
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
            if (Object.keys(valores).length>0) studies.push({id:id,name:name,valores:valores});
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

  /**
   * No existe forma de leer otra temporalidad sin tocar la que el usuario
   * tiene abierta — ni siquiera el proyecto de referencia de 78 herramientas
   * lo resuelve, todas sus lecturas reflejan el gráfico activo. La única
   * técnica real es cambiar, leer, y volver a la original al final: el
   * gráfico va a cambiar de vista un instante frente al usuario.
   */
  async estadoMultiTemporalidad(resoluciones: string[]): Promise<unknown> {
    const lista = JSON.stringify(resoluciones.slice(0, 5));
    return this.evaluar(`(async function(){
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

  async cambiarSimbolo(simbolo: string): Promise<unknown> {
    const seguro = JSON.stringify(simbolo);
    return this.evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      chart.setSymbol(${seguro},{});
      await new Promise(function(r){setTimeout(r,700);});
      return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
    })()`, true);
  }

  async cambiarTemporalidad(temporalidad: string): Promise<unknown> {
    const seguro = JSON.stringify(temporalidad);
    return this.evaluar(`(async function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      chart.setResolution(${seguro},{});
      await new Promise(function(r){setTimeout(r,500);});
      return {success:true,symbol:chart.symbol(),resolution:chart.resolution()};
    })()`, true);
  }

  async dibujarNivel(precio: number, etiqueta: string, color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    const overrides = JSON.stringify({ linecolor: colores[color.toLowerCase()] ?? colores.amarillo, linewidth: 2 });
    return this.evaluar(`(async function(){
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

  async crearAlerta(condicion: string, precio: number, mensaje: string): Promise<unknown> {
    const tipo = /menor|debajo|</i.test(condicion) ? 'less' : /mayor|encima|>/i.test(condicion) ? 'greater' : 'cross';
    return this.evaluar(`(function(){
      var ms=window.TradingViewApi._activeChartWidgetWV.value()._chartWidget.model().mainSeries();
      var sym=(ms.proSymbol&&ms.proSymbol())||(ms.symbol&&ms.symbol());
      if(!sym)return {success:false,error:'No pude leer el símbolo actual'};
      var payload={conditions:[{type:${JSON.stringify(tipo)},frequency:'on_first_fire',series:[{type:'barset'},{type:'value',value:${precio}}],resolution:'1'}],symbol:'={"symbol":"'+sym+'"}',resolution:'1',message:${JSON.stringify(mensaje)},sound_file:'alert/fired',sound_duration:0,popup:true,auto_deactivate:true,email:false,sms_over_email:false,mobile_push:true,web_hook:null,name:null,expiration:new Date(Date.now()+30*24*3600*1000).toISOString(),active:true,ignore_warnings:true};
      var x=new XMLHttpRequest();x.open('POST','https://pricealerts.tradingview.com/create_alert',false);x.withCredentials=true;x.setRequestHeader('Content-Type','text/plain;charset=UTF-8');x.send(JSON.stringify({payload:payload}));
      var data={};try{data=JSON.parse(x.responseText);}catch(e){}
      return data.s==='ok'?{success:true,symbol:sym,price:${precio},alert_id:data.r&&data.r.alert_id}:{success:false,error:data.errmsg||('HTTP '+x.status)};
    })()`);
  }

  cerrar(): void {
    this.socket?.close();
    this.socket = null;
  }

  private async objetivo(): Promise<ObjetivoCdp | null> {
    const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
      signal: AbortSignal.timeout(1500),
    });
    if (!respuesta.ok) return null;
    const objetivos = (await respuesta.json()) as ObjetivoCdp[];
    return objetivos.find((item) => item.type === 'page' && /tradingview\.com\/chart/i.test(item.url ?? ''))
      ?? objetivos.find((item) => item.type === 'page' && /tradingview/i.test(item.url ?? ''))
      ?? null;
  }

  private async conectar(): Promise<WebSocket> {
    if (this.socket?.readyState === WebSocket.OPEN) return this.socket;
    const objetivo = await this.objetivo();
    if (!objetivo?.webSocketDebuggerUrl) throw new Error('TradingView Desktop no expuso un gráfico controlable.');
    const socket = new WebSocket(objetivo.webSocketDebuggerUrl);
    await new Promise<void>((resolver, rechazar) => {
      const tiempo = setTimeout(() => rechazar(new Error('TradingView tardó demasiado en responder.')), 3500);
      socket.once('open', () => { clearTimeout(tiempo); resolver(); });
      socket.once('error', (error) => { clearTimeout(tiempo); rechazar(error); });
    });
    socket.on('message', (datos) => this.alMensaje(String(datos)));
    socket.on('close', () => { if (this.socket === socket) this.socket = null; });
    this.socket = socket;
    await this.enviar('Runtime.enable', {});
    return socket;
  }

  private async evaluar(expression: string, awaitPromise = false): Promise<unknown> {
    const respuesta = await this.enviar('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    const resultado = respuesta as RespuestaCdp['result'];
    if (resultado?.exceptionDetails) {
      throw new Error(resultado.exceptionDetails.exception?.description ?? resultado.exceptionDetails.text ?? 'TradingView rechazó la acción.');
    }
    return resultado?.result?.value;
  }

  private async enviar(method: string, params: Record<string, unknown>): Promise<unknown> {
    const socket = await this.conectar();
    const id = ++this.secuencia;
    const promesa = new Promise<unknown>((resolver, rechazar) => {
      this.pendientes.set(id, { resolver, rechazar });
      setTimeout(() => {
        if (this.pendientes.delete(id)) rechazar(new Error(`TradingView no respondió a ${method}.`));
      }, 5000);
    });
    socket.send(JSON.stringify({ id, method, params }));
    return promesa;
  }

  private alMensaje(texto: string): void {
    const mensaje = JSON.parse(texto) as RespuestaCdp;
    if (mensaje.id === undefined) return;
    const pendiente = this.pendientes.get(mensaje.id);
    if (!pendiente) return;
    this.pendientes.delete(mensaje.id);
    if (mensaje.error) pendiente.rechazar(new Error(mensaje.error.message ?? 'Error CDP'));
    else pendiente.resolver(mensaje.result);
  }
}
