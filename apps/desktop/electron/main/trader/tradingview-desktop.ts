import WebSocket from 'ws';
import { esEtiquetaSensible, indiceDeControl } from '../herramientas-definicion.js';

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

// --- UI genérica (trader_buscar_en_pantalla / trader_clickear_en_pantalla) -----
//
// Port de la técnica de árbol de accesibilidad que ya usa navegador.ts para el
// Navegador Quantum embebido (mismo enfoque que Playwright MCP: leer el árbol
// que también usa un lector de pantalla, no un querySelectorAll ciego a Shadow
// DOM o componentes propios). Acá se porta -no se comparte- porque el
// transporte es distinto: navegador.ts usa `webContents.debugger` (CDP nativo
// de Electron sobre SU PROPIA ventana); TradingView Desktop es un proceso
// externo, así que va por el WebSocket crudo que ya abre `enviar()`.
//
// Resuelve de un saque lo que no tiene API interna: cerrar diálogos, tildar
// casilleros de estilo (el fill de Bollinger Bands, que TradingView documenta
// explícitamente como no soportado vía API).

const ROLES_INTERACTIVOS = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio',
  'switch', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option',
  'slider', 'spinbutton',
]);
const MAXIMO_CONTROLES = 80;
const MAXIMO_CANDIDATOS = 200;
const LOTE_CONCURRENTE = 10;
const MUNDO_AISLADO_NOMBRE = 'quantum-tradingview-aislado';
const PATRON_SENSIBLE =
  '\\b(comprar|pagar|purchase|buy|checkout|place order|borrar|eliminar|delete|remove|publicar|publish|enviar|send|submit|confirmar|confirm|autorizar|authorize)\\b';

interface ControlPantalla {
  id: string;
  tipo: string;
  etiqueta: string;
  sensible: boolean;
}

interface ControlInternoTv {
  tipo: string;
  etiqueta: string;
  sensible: boolean;
  backendNodeId: number;
}

interface NodoAX {
  nodeId: string;
  ignored: boolean;
  role?: { value?: string };
  name?: { value?: string };
  backendDOMNodeId?: number;
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

interface DetalleElementoTv {
  tipo: string;
  etiqueta: string;
  sensible: boolean;
}

function esFocuseable(nodo: NodoAX): boolean {
  return nodo.properties?.some((p) => p.name === 'focusable' && p.value?.value === true) === true;
}

const FUNCION_DETALLE = `function() {
  const limpiar = (v, max) => String(v || '').replace(/\\s+/g, ' ').trim().slice(0, max || 180);
  const attr = (nombre) => (this.getAttribute ? this.getAttribute(nombre) : null);
  const etiqueta = limpiar(attr('aria-label') || this.innerText || attr('title') || attr('alt') || attr('name') || attr('value'));
  const sensible = new RegExp('${PATRON_SENSIBLE}', 'i').test(etiqueta);
  return {
    tipo: (this.tagName || '').toLowerCase() + (attr('type') ? ':' + attr('type') : ''),
    etiqueta,
    sensible,
  };
}`;

const FUNCION_CLIC = `function() {
  this.scrollIntoView({ block: 'center', inline: 'center' });
  this.focus();
  this.click();
  return true;
}`;

/** Control local acotado de TradingView Desktop. No lee credenciales. */
export class TradingViewDesktop {
  private socket: WebSocket | null = null;
  private secuencia = 0;
  private readonly pendientes = new Map<number, { resolver: (valor: unknown) => void; rechazar: (error: Error) => void }>();
  /**
   * `qh-N` (1-based, mismo formato que `indiceDeControl`) → backendNodeId de
   * CDP. Se rearma en cada `buscarEnPantalla`. Array propio, separado del que
   * usa el Navegador Quantum: cada herramienta resuelve sus ids contra su
   * propia última inspección, así que compartir el mismo formato de id no
   * genera ambigüedad en el código (sí hay que decirle al modelo que no
   * mezcle una herramienta con la otra — ver INSTRUCCIONES_TRADER).
   */
  private controlesPantalla: number[] = [];

  // --- Conexion separada para la barra de tabs ------------------------------
  // La barra vive en un target CDP distinto del grafico (app/window/index.html,
  // ventana Electron aparte -- ver CLAUDE.md "TradingView Desktop es MSIX").
  // Socket propio: no comparte estado con la conexion al grafico.
  private socketTabs: WebSocket | null = null;
  private secuenciaTabs = 0;
  private readonly pendientesTabs = new Map<number, { resolver: (valor: unknown) => void; rechazar: (error: Error) => void }>();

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

  /**
   * A diferencia de leer el gráfico, agregar un indicador no tiene una API
   * directa: hay que abrir el diálogo de Indicadores, escribir, y clickear
   * la fila que matchea. Selectores por `data-name`/estructura (no por clases
   * hasheadas, que cambian en cada build de TradingView) — mismo criterio
   * que usan proyectos de código abierto de automatización de TradingView
   * por CDP. Verificado en vivo agregando Bandas de Bollinger.
   *
   * Devuelve el esquema real de inputs (id/nombre/valor) para que quien
   * llame pueda ajustar parámetros después por su id real, en vez de
   * adivinar cómo se llama internamente "período" o "desviación".
   */
  async agregarIndicador(nombre: string): Promise<unknown> {
    const consulta = JSON.stringify(nombre);
    return this.evaluar(`(async function(){
      function delay(ms){return new Promise(function(r){setTimeout(r,ms);});}
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var dlgSel='[data-name="indicators-dialog"]';
      var before=chart.getAllStudies().map(function(s){return s.id;});
      if(!document.querySelector(dlgSel)){
        var boton=document.querySelector('[data-name="open-indicators-dialog"]');
        if(!boton) return {success:false,error:'No encontré el botón de indicadores en TradingView.'};
        boton.click();
      }
      var abierto=false;
      for(var i=0;i<20;i++){ await delay(200); if(document.querySelector(dlgSel+' input')){abierto=true;break;} }
      if(!abierto) return {success:false,error:'El diálogo de indicadores no abrió a tiempo.'};
      var input=document.querySelector(dlgSel+' input');
      var setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      setter.call(input, ${consulta});
      input.dispatchEvent(new Event('input',{bubbles:true}));
      await delay(1200);
      var dlg=document.querySelector(dlgSel);
      var scroll=dlg.querySelector('[class*="scroll"]')||dlg;
      var filas=scroll.querySelectorAll('[class*="container"]');
      var want=${consulta}.toLowerCase();
      var seccion=null, exacto=null, contiene=null;
      for(var fi=0;fi<filas.length;fi++){
        var f=filas[fi];
        var h3=f.querySelector('h3');
        if(h3 && h3.parentElement===f){ seccion=(h3.textContent||'').trim().toLowerCase(); continue; }
        var tituloEl=f.querySelector('[class*="title"]');
        if(!tituloEl) continue;
        var titulo=(tituloEl.textContent||'').trim();
        var tl=titulo.toLowerCase();
        if(tl===want && !exacto) exacto={fila:f,titulo:titulo};
        if(tl.indexOf(want)!==-1 && !contiene) contiene={fila:f,titulo:titulo};
      }
      var elegido=exacto||contiene;
      var cerrar=function(){
        var c=dlg.querySelector('[data-name="close"]');
        if(!c) c=dlg.querySelector('button[class*="close"]');
        if(!c) c=dlg.querySelector('.close-button');
        if(!c) c=dialog.querySelector('[data-name="close"]');
        if(!c){
          var allBtns=dlg.querySelectorAll('button');
          for(var bi=0;bi<allBtns.length;bi++){
            var btn=allBtns[bi];
            var lbl=(btn.getAttribute('aria-label')||btn.textContent||'').toLowerCase();
            if(lbl.indexOf('close')!==-1||lbl.indexOf('cerrar')!==-1||btn.textContent==='×'||btn.textContent==='X'){
              c=btn;break;
            }
          }
        }
        if(c) c.click();
        else{
          try{dlg.style.display='none';}catch(e){}
          try{dlg.remove();}catch(e){}
        }
      };
      if(!elegido){ cerrar(); return {success:false,error:'No encontré "'+want+'" en la búsqueda de indicadores.'}; }
      elegido.fila.click();
      await delay(1500);
      cerrar();
      await delay(500);
      if(document.querySelector(dlgSel)) cerrar();
      var after=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var beforeSet={}; for(var bi=0;bi<before.length;bi++) beforeSet[before[bi]]=true;
      var nuevos=after.filter(function(s){return !beforeSet[s.id];});
      var nuevo=nuevos[0];
      if(!nuevo) return {success:false,error:'Se cerró el diálogo pero no se agregó ningún indicador nuevo.'};
      var esquema=[];
      try {
        var study=chart.getStudyById(nuevo.id);
        var valores=study.getInputValues();
        for(var vi=0;vi<valores.length;vi++){
          var v=valores[vi];
          // Campos internos del script Pine, no parámetros: en 'text' viaja
          // el código fuente completo (base64). Nunca deben ofrecerse como
          // ajustables. Filtramos por id conocido y por strings largos como
          // red de seguridad ante otros campos internos no previstos.
          if (v.id==='text' || v.id==='pineId' || v.id==='pineVersion') continue;
          if (typeof v.value==='string' && v.value.length>40) continue;
          esquema.push({id:v.id,name:v.name,value:v.value});
        }
      } catch(e) {}
      return {success:true,entity_id:nuevo.id,name:nuevo.name,inputs:esquema};
    })()`, true);
  }

  /** Ajusta inputs de un indicador ya agregado, por su id real (ver agregarIndicador). */
  async configurarIndicador(entityId: string, inputs: Record<string, number>): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    const bloqueados = new Set(['text', 'pineId', 'pineVersion']);
    const entradas = Object.entries(inputs).filter(([clave]) => !bloqueados.has(clave));
    if (entradas.length === 0) {
      throw new Error('Ningún parámetro pedido es ajustable: son campos internos del indicador, no configuración.');
    }
    const overridesSeguro = JSON.stringify(Object.fromEntries(entradas));
    return this.evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var study=chart.getStudyById(${idSeguro});
      if(!study) return {success:false,error:'No encontré el indicador ${entityId.replace(/'/g, '')}.'};
      var actuales=study.getInputValues();
      var overrides=${overridesSeguro};
      var aplicados={};
      for(var i=0;i<actuales.length;i++){
        if(Object.prototype.hasOwnProperty.call(overrides,actuales[i].id)){
          actuales[i].value=overrides[actuales[i].id];
          aplicados[actuales[i].id]=overrides[actuales[i].id];
        }
      }
      study.setInputValues(actuales);
      return {success:true,entity_id:${idSeguro},aplicados:aplicados};
    })()`);
  }

  /**
   * Elimina y verifica un indicador por id o nombre visible.
   *
   * Resolver el nombre dentro de la misma operación evita que el modelo tenga
   * que inventar un id o simular clics cuando la persona dice simplemente
   * "borrá Sessions". La respuesta sólo declara éxito si getAllStudies()
   * confirma que el id desapareció.
   */
  async eliminarIndicador(entityId?: string, nombre?: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId ?? '');
    const nombreSeguro = JSON.stringify(nombre ?? '');
    return this.evaluar(`(async function(){
      function delay(ms){return new Promise(function(r){setTimeout(r,ms);});}
      function normalizar(valor){
        var limpio=String(valor||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();
        limpio=limpio.replace(/\\bsesiones\\b/g,'sessions').replace(/\\bsesion\\b/g,'session');
        limpio=limpio.replace(/\\bbandas? de bollinger\\b/g,'bollinger');
        return limpio.replace(/\\bindicador(?:es)?\\b/g,'').replace(/[^a-z0-9]+/g,' ').trim();
      }
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var antes=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var idPedido=${idSeguro};
      var nombrePedido=${nombreSeguro};
      var encontrado=idPedido?antes.find(function(s){return s.id===idPedido;}):null;
      if(!encontrado && nombrePedido){
        var buscado=normalizar(nombrePedido);
        encontrado=antes.find(function(s){return normalizar(s.name)===buscado;})||null;
        if(!encontrado){
          var parciales=antes.filter(function(s){
            var actual=normalizar(s.name);
            return actual.indexOf(buscado)!==-1||buscado.indexOf(actual)!==-1;
          });
          if(parciales.length===1) encontrado=parciales[0];
          else if(parciales.length>1) {
            return {success:false,error:'Hay más de un indicador que coincide con "'+nombrePedido+'".',coincidencias:parciales};
          }
        }
      }
      if(!encontrado) return {
        success:false,
        error:'No encontré el indicador solicitado.',
        buscado:nombrePedido||idPedido,
        disponibles:antes
      };
      chart.removeEntity(encontrado.id);
      await delay(300);
      var despues=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var sigue=despues.some(function(s){return s.id===encontrado.id;});
      if(sigue) return {
        success:false,
        error:'TradingView recibió el pedido pero el indicador sigue en el gráfico.',
        entity_id:encontrado.id,
        nombre:encontrado.name
      };
      return {
        success:true,
        verificado:true,
        entity_id:encontrado.id,
        nombre:encontrado.name,
        accion:'eliminado',
        indicadores_restantes:despues
      };
    })()`, true);
  }

  /** Muestra u oculta un indicador por su entity_id (ver agregarIndicador). */
  async alternarIndicador(entityId: string, visible: boolean): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return this.evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var study;
      try{study=chart.getStudyById(${idSeguro});}catch(e){study=null;}
      if(!study) return {success:false,error:'No encontré el indicador ${entityId.replace(/'/g, '')}.'};
      var nombre='';
      try{var m=study.metaInfo&&study.metaInfo();nombre=(m&&m.description)||'';}catch(e){}
      study.setVisible(${visible ? 'true' : 'false'});
      return {success:true,entity_id:${idSeguro},nombre:nombre,visible:${visible ? 'true' : 'false'}};
    })()`);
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

  /**
   * `createMultipointShape` con dos puntos reales -- no `horizontal_line`
   * fijo. "El último máximo/mínimo" se resuelve leyendo `bars.valueAt()`
   * sobre las últimas 30 velas, el mismo mecanismo que ya usa
   * `estadoGrafico()`: nunca se inventa un timestamp, se lee el real de la
   * vela donde ocurrió ese extremo. Compartido por tendencia, Fibonacci y
   * rectángulo -- las tres sólo cambian el `shape` nativo que reciben.
   */
  private async dibujarFigura2Puntos(
    shape: string,
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
    overrides: Record<string, unknown> = {},
  ): Promise<unknown> {
    return this.evaluar(`(async function(){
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

  async dibujarTendencia(
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
    color: string,
  ): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    return this.dibujarFigura2Puntos('trend_line', desde, hasta, etiqueta, {
      linecolor: colores[color.toLowerCase()] ?? colores.amarillo,
      linewidth: 2,
    });
  }

  /**
   * Retroceso de Fibonacci nativo de TradingView, no una linea con nombre.
   * `fib_retracement` es el shape type real que documenta el propio
   * "Advanced Charts" de TradingView (createMultipointShape) -- verificado
   * contra esa documentacion publica, no adivinado.
   */
  async dibujarFibonacci(
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
  ): Promise<unknown> {
    return this.dibujarFigura2Puntos('fib_retracement', desde, hasta, etiqueta);
  }

  /**
   * Rectángulo nativo de TradingView (`rectangle`, parte del catálogo oficial
   * `SupportedLineTools` de la Advanced Charts) entre dos puntos reales del
   * gráfico -- para marcar una zona o rango, no una línea.
   */
  async dibujarRectangulo(
    desde: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    hasta: 'ultimo_maximo' | 'ultimo_minimo' | 'precio_actual',
    etiqueta: string,
  ): Promise<unknown> {
    return this.dibujarFigura2Puntos('rectangle', desde, hasta, etiqueta);
  }

  /**
   * Dibuja una posición Long en el gráfico con Entry, Stop Loss y Take Profit.
   * Usa la herramienta nativa de TradingView `long_position`.
   * `sl` y `tp` son precios reales; se convierten a ticks internos via pricescale.
   */
  async dibujarLongPosition(
    entrada: number,
    sl: number,
    tp: number,
    etiqueta: string,
  ): Promise<unknown> {
    return this.evaluar(`(async function(){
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

  /**
   * Dibuja una posición Short en el gráfico con Entry, Stop Loss y Take Profit.
   * Usa la herramienta nativa de TradingView `short_position`.
   */
  async dibujarShortPosition(
    entrada: number,
    sl: number,
    tp: number,
    etiqueta: string,
  ): Promise<unknown> {
    return this.evaluar(`(async function(){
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

  async cambiarLayout(layout: string): Promise<unknown> {
    const seguro = JSON.stringify(layout);
    return this.evaluar(`(function(){
      var col=window.TradingViewApi._chartWidgetCollection;
      if(!col||typeof col.setLayout!=='function') return {success:false,error:'No pude acceder a la colección de layouts de TradingView.'};
      col.setLayout(${seguro});
      return {success:true,layout:${seguro}};
    })()`);
  }

  /**
   * Lee los símbolos visibles en el panel de Watchlist de TradingView Desktop.
   * Usa el árbol de accesibilidad — mismo enfoque que buscarEnPantalla.
   * El panel de watchlist debe estar abierto (visible en la UI).
   */
  async leerWatchlist(): Promise<unknown> {
    await this.enviar('DOM.enable', {});
    await this.enviar('Accessibility.enable', {});
    const { nodes } = await this.enviar('Accessibility.getFullAXTree', {}) as { nodes: NodoAX[] };

    const simbolos: string[] = [];
    const patronSimbolo = /^[A-Z0-9._:/!-]{1,20}$/;

    for (const nodo of nodes) {
      if (nodo.ignored) continue;
      const rol = nodo.role?.value ?? '';
      const texto = (nodo.name?.value ?? '').trim();
      if (!texto) continue;

      if (rol === 'listitem' || rol === 'button' || rol === 'option' || rol === 'statictext') {
        const partes = texto.split(/[\s·|]/);
        for (const parte of partes) {
          const limpio = parte.trim().toUpperCase();
          if (patronSimbolo.test(limpio) && !simbolos.includes(limpio)) {
            simbolos.push(limpio);
          }
        }
      }
    }

    return { success: true, simbolos: simbolos, cantidad: simbolos.length };
  }

  /** Elimina un dibujo (línea, nivel, tendencia) por su entity_id. */
  async eliminarDibujo(entityId: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return this.evaluar(`(function(){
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

  /** Elimina TODOS los dibujos del gráfico de una vez. */
  async eliminarTodosLosDibujos(): Promise<unknown> {
    return this.evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var antes=chart.getAllShapes().length;
      chart.removeAllShapes();
      return {success:true,eliminados:antes};
    })()`);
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

  /**
   * Lee el árbol de accesibilidad de TradingView Desktop y numera lo
   * interactivo: diálogos abiertos, casilleros de estilo, botones sin API
   * pública. Usar antes de `clickearEnPantalla`, igual que
   * `inspeccionar_pagina` antes de `hacer_click` en el Navegador Quantum.
   */
  async buscarEnPantalla(): Promise<{ controles: ControlPantalla[] }> {
    await this.enviar('DOM.enable', {});
    await this.enviar('Accessibility.enable', {});
    const mundo = await this.mundoAislado();
    const candidatos = await this.candidatosAX();

    const encontrados: ControlInternoTv[] = [];
    for (let inicio = 0; inicio < candidatos.length && encontrados.length < MAXIMO_CONTROLES; inicio += LOTE_CONCURRENTE) {
      const lote = candidatos.slice(inicio, inicio + LOTE_CONCURRENTE);
      const resueltos = await Promise.all(lote.map((nodo) => this.armarControl(nodo, mundo)));
      for (const control of resueltos) {
        if (control !== null) encontrados.push(control);
        if (encontrados.length >= MAXIMO_CONTROLES) break;
      }
    }

    this.controlesPantalla = encontrados.map((c) => c.backendNodeId);
    return {
      controles: encontrados.map((c, indice) => ({
        id: `qh-${indice + 1}`,
        tipo: c.tipo,
        etiqueta: c.etiqueta,
        sensible: c.sensible,
      })),
    };
  }

  /** Clic en un control devuelto por `buscarEnPantalla`. Acción sensible exige `confirmado`. */
  async clickearEnPantalla(control: unknown, confirmado: boolean, textoRespaldo?: string): Promise<string> {
    const indice = indiceDeControl(control);
    const respaldo = (textoRespaldo ?? '').trim().slice(0, 180);
    const mundo = await this.mundoAislado();

    let backendNodeId = this.controlesPantalla[indice];
    let porRespaldo = false;
    let objeto = backendNodeId === undefined ? null : await this.resolverEnMundoAislado(backendNodeId, mundo);

    if (objeto === null) {
      const encontrado = await this.buscarControlPorTexto(respaldo, mundo);
      if (encontrado === null) {
        throw new Error('el control cambió y no encontré nada parecido; buscá en pantalla de nuevo');
      }
      backendNodeId = encontrado;
      porRespaldo = true;
      objeto = await this.resolverEnMundoAislado(backendNodeId, mundo);
      if (objeto === null) throw new Error('el control cambió; buscá en pantalla de nuevo');
    }

    const detalle = await this.detalleDe(objeto.objectId);
    if (detalle === null) throw new Error('el control cambió; buscá en pantalla de nuevo');
    if ((detalle.sensible || esEtiquetaSensible(detalle.etiqueta)) && !confirmado) {
      throw new Error(`CONFIRMACION_REQUERIDA: ${detalle.etiqueta || String(control)}`);
    }

    const resultado = await this.enviar('Runtime.callFunctionOn', {
      objectId: objeto.objectId,
      functionDeclaration: FUNCION_CLIC,
      returnByValue: true,
      userGesture: true,
    }) as { result?: { value?: boolean } };
    if (resultado.result?.value !== true) throw new Error('el control cambió; buscá en pantalla de nuevo');

    return porRespaldo
      ? `El identificador había cambiado; encontré "${detalle.etiqueta || respaldo}" por el texto y le hice clic.`
      : `Hice clic en ${detalle.etiqueta || String(control)}.`;
  }

  // --- Tabs -------------------------------------------------------------
  //
  // Cada tab en la barra es un <div id="{tabId}" class="tab ...">. Ese
  // mismo tabId es el que trae `rendererInitialData` de la pagina de
  // contenido de esa tab (verificado en vivo el 2026-08-17 comparando el
  // id del div contra el query param de la pagina "Nueva pestaña"), asi
  // que sirve para correlacionar la barra con su contenido real si hace
  // falta mas adelante. No hay data-name acá (a diferencia de los diálogos
  // del gráfico): es DOM común con clases propias, pero el mismo truco de
  // clic sintético que ya funciona en buscarEnPantalla/agregarIndicador
  // sirve igual -- no es una página hostil, es el shell propio de la app.

  /** Lista las tabs abiertas: id real, título visible, y si es la activa. */
  async listarPestanas(): Promise<{ pestanas: Array<{ id: string; titulo: string; activa: boolean }> }> {
    const resultado = await this.evaluarTabs(`(function(){
      var tabs=Array.from(document.querySelectorAll('.tabs-container > .tab'));
      return tabs.map(function(t){
        var titulo=t.querySelector('.tab-title .title, .tab-title')?.textContent||'';
        return {id:t.id, titulo:titulo.trim(), activa:t.classList.contains('active')};
      });
    })()`) as Array<{ id: string; titulo: string; activa: boolean }>;
    return { pestanas: resultado };
  }

  /** Activa una tab ya abierta por su id (ver `listarPestanas`). */
  async cambiarPestana(id: string): Promise<unknown> {
    return this.evaluarTabs(`(function(){
      var tab=document.getElementById(${JSON.stringify(id)});
      if(!tab) return {success:false,error:'No encontré esa pestaña. Volvé a listar las pestañas.'};
      tab.click();
      return {success:true,id:${JSON.stringify(id)}};
    })()`);
  }

  /** Abre una tab nueva y la navega a un gráfico. */
  async nuevaPestana(): Promise<unknown> {
    // 1. Abrir la tab nueva
    const resultado = await this.evaluarTabs(`(function(){
      var boton=document.querySelector('.create-new-tab-button');
      if(!boton) return {success:false,error:'No encontré el botón de pestaña nueva.'};
      var antes=document.querySelectorAll('.tabs-container > .tab').length;
      boton.click();
      return {success:true,antes:antes};
    })()`);

    // 2. Esperar a que la tab se abra
    await new Promise<void>((r) => setTimeout(r, 1500));

    // 3. Navegar la tab activa a un chart
    //    La tab nueva abre "Nueva pestaña" sin gráfico. Necesitamos encontrar
    //    el target CDP de esa tab y navegarlo a chart.
    try {
      const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
        signal: AbortSignal.timeout(2000),
      });
      if (respuesta.ok) {
        const objetivos = (await respuesta.json()) as ObjetivoCdp[];
        // Buscar el target "Nueva pestaña" (about:blank o tradingview sin chart)
        const nuevaTab = objetivos.find(
          (t) => t.type === 'page' && t.url && (t.url === 'about:blank' || /new.tab/i.test(t.url) || /tradingview\.com\/chart\/?$/i.test(t.url)),
        );
        if (nuevaTab?.webSocketDebuggerUrl) {
          const socket = new WebSocket(nuevaTab.webSocketDebuggerUrl);
          await new Promise<void>((resolver, rechazar) => {
            const timer = setTimeout(() => rechazar(new Error('timeout')), 3000);
            socket.once('open', () => { clearTimeout(timer); resolver(); });
            socket.once('error', (e) => { clearTimeout(timer); rechazar(e); });
          });
          // Navegar a chart
          const navId = 1;
          socket.send(JSON.stringify({
            id: navId,
            method: 'Page.navigate',
            params: { url: 'https://www.tradingview.com/chart/' },
          }));
          await new Promise<void>((r) => setTimeout(r, 2000));
          socket.close();
        }
      }
    } catch {
      // Si falla la navegación, al menos la tab se abrió
    }

    return resultado;
  }

  /**
   * Cierra una tab por id. El botón real (`button.close-tab-button`,
   * accesible como "close-tab-button") sólo se monta en el DOM al hacer
   * hover -- React lo escucha por `mouseover` (que burbujea), no por
   * `mouseenter` directo (no burbujea, nunca llega al listener delegado).
   * Con `mouseenter` el clic caía en el contenedor y sólo cambiaba de tab
   * en vez de cerrarla. Verificado en vivo el 2026-08-17.
   */
  async cerrarPestana(id: string): Promise<unknown> {
    return this.evaluarTabs(`(function(){
      var tab=document.getElementById(${JSON.stringify(id)});
      if(!tab) return {success:false,error:'No encontré esa pestaña. Volvé a listar las pestañas.'};
      tab.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
      var cerrar=tab.querySelector('.tab-close-button-container button');
      if(!cerrar) return {success:false,error:'No encontré el botón de cerrar de esa pestaña.'};
      cerrar.click();
      return {success:true,id:${JSON.stringify(id)}};
    })()`);
  }

  cerrar(): void {
    this.socket?.close();
    this.socket = null;
    this.socketTabs?.close();
    this.socketTabs = null;
  }

  private async mundoAislado(): Promise<number> {
    const { frameTree } = await this.enviar('Page.getFrameTree', {}) as { frameTree: { frame: { id: string } } };
    const { executionContextId } = await this.enviar('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: MUNDO_AISLADO_NOMBRE,
    }) as { executionContextId: number };
    return executionContextId;
  }

  private async resolverEnMundoAislado(backendNodeId: number, mundo: number): Promise<{ objectId: string } | null> {
    try {
      const { object } = await this.enviar('DOM.resolveNode', {
        backendNodeId,
        executionContextId: mundo,
      }) as { object: { objectId: string } };
      return object;
    } catch {
      return null;
    }
  }

  private async detalleDe(objectId: string): Promise<DetalleElementoTv | null> {
    try {
      const { result } = await this.enviar('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: FUNCION_DETALLE,
        returnByValue: true,
      }) as { result: { value: DetalleElementoTv } };
      return result.value;
    } catch {
      return null;
    }
  }

  private async candidatosAX(): Promise<NodoAX[]> {
    const { nodes } = await this.enviar('Accessibility.getFullAXTree', {}) as { nodes: NodoAX[] };
    const candidatos = nodes.filter((nodo) => {
      if (nodo.ignored || nodo.backendDOMNodeId === undefined) return false;
      const rol = nodo.role?.value ?? '';
      if (ROLES_INTERACTIVOS.has(rol)) return true;
      return rol !== 'generic' && rol !== '' && esFocuseable(nodo);
    });
    return candidatos.slice(0, MAXIMO_CANDIDATOS);
  }

  private async armarControl(nodo: NodoAX, mundo: number): Promise<ControlInternoTv | null> {
    const backendNodeId = nodo.backendDOMNodeId as number;
    try {
      await this.enviar('DOM.getBoxModel', { backendNodeId });
    } catch {
      return null;
    }
    const objeto = await this.resolverEnMundoAislado(backendNodeId, mundo);
    if (objeto === null) return null;
    const detalle = await this.detalleDe(objeto.objectId);
    if (detalle === null) return null;
    return { tipo: detalle.tipo, etiqueta: detalle.etiqueta || nodo.name?.value || '', sensible: detalle.sensible, backendNodeId };
  }

  /** Cuando el `qh-N` quedó viejo, busca por el texto entre los mismos candidatos de accesibilidad. */
  private async buscarControlPorTexto(respaldo: string, mundo: number): Promise<number | null> {
    if (!respaldo) return null;
    const candidatos = await this.candidatosAX();
    const limpiar = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
    const exacto = candidatos.find((n) => limpiar(n.name?.value) === respaldo);
    const parcial = exacto ?? candidatos.find((n) => limpiar(n.name?.value).includes(respaldo));
    if (parcial?.backendDOMNodeId === undefined) return null;
    const objeto = await this.resolverEnMundoAislado(parcial.backendDOMNodeId, mundo);
    return objeto === null ? null : parcial.backendDOMNodeId;
  }

  private async objetivo(): Promise<ObjetivoCdp | null> {
    const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
      signal: AbortSignal.timeout(1500),
    });
    if (!respuesta.ok) return null;
    const objetivos = (await respuesta.json()) as ObjetivoCdp[];
    // OJO: "tradingview" solo (sin ".com") da falso positivo contra la copia
    // local (carpeta "TradingViewCDP") en un lanzamiento fresco sin chart
    // abierto -- terminaba conectando a la pestaña nueva en vez del grafico.
    // Verificado en vivo el 2026-08-17.
    return objetivos.find((item) => item.type === 'page' && /tradingview\.com\/chart/i.test(item.url ?? ''))
      ?? objetivos.find((item) => item.type === 'page' && /tradingview\.com/i.test(item.url ?? ''))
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

  private async objetivoTabs(): Promise<ObjetivoCdp | null> {
    const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
      signal: AbortSignal.timeout(1500),
    });
    if (!respuesta.ok) return null;
    const objetivos = (await respuesta.json()) as ObjetivoCdp[];
    return objetivos.find((item) => item.type === 'page' && /app[/\\]window[/\\]index\.html/i.test(item.url ?? ''))
      ?? null;
  }

  private async conectarTabs(): Promise<WebSocket> {
    if (this.socketTabs?.readyState === WebSocket.OPEN) return this.socketTabs;
    const objetivo = await this.objetivoTabs();
    if (!objetivo?.webSocketDebuggerUrl) throw new Error('TradingView Desktop no expuso la barra de pestañas.');
    const socket = new WebSocket(objetivo.webSocketDebuggerUrl);
    await new Promise<void>((resolver, rechazar) => {
      const tiempo = setTimeout(() => rechazar(new Error('TradingView tardó demasiado en responder.')), 3500);
      socket.once('open', () => { clearTimeout(tiempo); resolver(); });
      socket.once('error', (error) => { clearTimeout(tiempo); rechazar(error); });
    });
    socket.on('message', (datos) => this.alMensajeTabs(String(datos)));
    socket.on('close', () => { if (this.socketTabs === socket) this.socketTabs = null; });
    this.socketTabs = socket;
    await this.enviarTabs('Runtime.enable', {});
    return socket;
  }

  private async evaluarTabs(expression: string): Promise<unknown> {
    const respuesta = await this.enviarTabs('Runtime.evaluate', { expression, returnByValue: true });
    const resultado = respuesta as RespuestaCdp['result'];
    if (resultado?.exceptionDetails) {
      throw new Error(resultado.exceptionDetails.exception?.description ?? resultado.exceptionDetails.text ?? 'TradingView rechazó la acción.');
    }
    return resultado?.result?.value;
  }

  private async enviarTabs(method: string, params: Record<string, unknown>): Promise<unknown> {
    const socket = await this.conectarTabs();
    const id = ++this.secuenciaTabs;
    const promesa = new Promise<unknown>((resolver, rechazar) => {
      this.pendientesTabs.set(id, { resolver, rechazar });
      setTimeout(() => {
        if (this.pendientesTabs.delete(id)) rechazar(new Error(`TradingView no respondió a ${method}.`));
      }, 5000);
    });
    socket.send(JSON.stringify({ id, method, params }));
    return promesa;
  }

  private alMensajeTabs(texto: string): void {
    const mensaje = JSON.parse(texto) as RespuestaCdp;
    if (mensaje.id === undefined) return;
    const pendiente = this.pendientesTabs.get(mensaje.id);
    if (!pendiente) return;
    this.pendientesTabs.delete(mensaje.id);
    if (mensaje.error) pendiente.rechazar(new Error(mensaje.error.message ?? 'Error CDP'));
    else pendiente.resolver(mensaje.result);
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
