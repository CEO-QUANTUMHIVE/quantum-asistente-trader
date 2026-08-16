/**
 * Navegador web controlado por Quantum.
 *
 * El contenido remoto vive en una BrowserWindow separada, sandboxeada y sin
 * preload. El modelo nunca recibe JavaScript arbitrario: solamente puede usar
 * las operaciones acotadas de esta clase.
 *
 * Cómo encuentra los controles — y por qué antes andaba mal:
 *
 * La primera versión juntaba controles con un `querySelectorAll` de una lista
 * fija de selectores (`button`, `a[href]`, `[role="button"]`...). Esa lista es
 * ciega a un montón de cosas reales: un `<div onclick>`, un componente propio
 * que renderiza su botón adentro de Shadow DOM, un menú armado con
 * `role="menuitem"` en un tag cualquiera. El modelo "no veía" esos botones
 * porque literalmente no estaban en la lista.
 *
 * Ahora se usa el **árbol de accesibilidad** de Chromium (el mismo que lee un
 * lector de pantalla) vía CDP (`webContents.debugger`, que Electron ya trae —
 * no hace falta instalar nada). Ese árbol entiende roles ARIA y Shadow DOM
 * mucho mejor que cualquier selector hecho a mano, y es el mismo enfoque que
 * usan Playwright MCP y el resto de las herramientas de automatización de
 * navegador serias.
 *
 * El truco de seguridad se mantiene igual que antes: la acción real (clic,
 * escribir, `focus`) se ejecuta en un *mundo aislado* de Chromium
 * (`Page.createIsolatedWorld`), así la página nunca puede pisar
 * `Element.prototype.click` para hacerse la que recibió un clic que no
 * recibió.
 */

import { BrowserWindow, session, type Session } from 'electron';
import {
  esEtiquetaSensible,
  indiceDeControl,
  type AccionNavegacion,
  type DireccionDesplazamiento,
} from './herramientas-definicion.js';

const PARTICION = 'persist:quantum-navegador';
const MAXIMO_CONTROLES = 80;
/** Instagram y similares devuelven miles de nodos "interactivos"; sin este tope se recorren todos. */
const MAXIMO_CANDIDATOS = 200;
/** Cuántos nodos se resuelven en simultáneo — de a uno, una página pesada tarda minutos. */
const LOTE_CONCURRENTE = 10;
const CDP_TIMEOUT_MS = 4000;
const MUNDO_AISLADO_NOMBRE = 'quantum-navegador-aislado';

/** Roles de accesibilidad que cuentan como "se puede interactuar con esto". */
const ROLES_INTERACTIVOS = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'slider',
  'spinbutton',
]);

const PATRON_SENSIBLE =
  '\\b(comprar|pagar|purchase|buy|checkout|place order|borrar|eliminar|delete|remove|publicar|publish|enviar|send|submit|confirmar|confirm|autorizar|authorize)\\b';

interface ControlPagina {
  id: string;
  tipo: string;
  etiqueta: string;
  placeholder: string;
  sensible: boolean;
  protegido: boolean;
}

/** Lo mismo que `ControlPagina`, más el nodo real — antes de que el modelo la vea nunca sale de acá. */
interface ControlInterno extends Omit<ControlPagina, 'id'> {
  backendNodeId: number;
}

export interface EstadoPagina {
  titulo: string;
  url: string;
  texto: string;
  controles: ControlPagina[];
}

interface NodoAX {
  nodeId: string;
  ignored: boolean;
  role?: { value?: string };
  name?: { value?: string };
  backendDOMNodeId?: number;
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

interface DetalleElemento {
  tipo: string;
  etiqueta: string;
  placeholder: string;
  protegido: boolean;
  sensible: boolean;
}

function esUrlWeb(valor: string): boolean {
  try {
    const url = new URL(valor);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function esFocuseable(nodo: NodoAX): boolean {
  return nodo.properties?.some((p) => p.name === 'focusable' && p.value?.value === true) === true;
}

/** Código que corre con `this` puesto en el elemento resuelto, adentro del mundo aislado. */
const FUNCION_DETALLE = `function() {
  const limpiar = (v, max) => String(v || '').replace(/\\s+/g, ' ').trim().slice(0, max || 180);
  const attr = (nombre) => (this.getAttribute ? this.getAttribute(nombre) : null);
  const tipoInput = limpiar(attr('type')).toLowerCase();
  const autocompletar = limpiar(attr('autocomplete')).toLowerCase();
  const etiqueta = limpiar(attr('aria-label') || this.innerText || attr('title') || attr('alt') || attr('name') || attr('value'));
  const placeholder = limpiar(attr('placeholder'));
  const protegido = tipoInput === 'password' || tipoInput === 'file' ||
    autocompletar.includes('password') || autocompletar.startsWith('cc-');
  const sensible = new RegExp('${PATRON_SENSIBLE}', 'i').test(etiqueta);
  return {
    tipo: (this.tagName || '').toLowerCase() + (tipoInput ? ':' + tipoInput : ''),
    etiqueta,
    placeholder,
    protegido,
    sensible,
  };
}`;

const FUNCION_CLIC = `function() {
  this.scrollIntoView({ block: 'center', inline: 'center' });
  this.focus();
  this.click();
  return true;
}`;

const FUNCION_ESCRIBIR = `function(valor) {
  const tipo = String(this.getAttribute('type') || '').toLowerCase();
  const autocomplete = String(this.getAttribute('autocomplete') || '').toLowerCase();
  if (tipo === 'password' || tipo === 'file' || autocomplete.includes('password') || autocomplete.startsWith('cc-')) {
    return { ok: false, error: 'campo protegido' };
  }
  const admiteTexto = this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement || this.isContentEditable;
  if (!admiteTexto) return { ok: false, error: 'el control no admite texto' };
  this.scrollIntoView({ block: 'center', inline: 'center' });
  this.focus();
  if (this.isContentEditable) {
    this.textContent = valor;
  } else {
    const prototipo = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototipo, 'value')?.set?.call(this, valor);
  }
  this.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: valor }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true };
}`;

export class NavegadorQuantum {
  private ventana: BrowserWindow | null = null;
  private sesionConfigurada = false;
  /** `qh-N` (1-based) → backendNodeId de CDP. Se rearma en cada `inspeccionar`. */
  private controles: number[] = [];

  private configurarSesion(sesionWeb: Session): void {
    if (this.sesionConfigurada) return;
    this.sesionConfigurada = true;
    sesionWeb.setPermissionRequestHandler((_contenido, _permiso, responder) => responder(false));
    sesionWeb.setPermissionCheckHandler(() => false);
    sesionWeb.on('will-download', (evento) => evento.preventDefault());
  }

  private crearVentana(): BrowserWindow {
    const sesionWeb = session.fromPartition(PARTICION);
    this.configurarSesion(sesionWeb);

    const ventana = new BrowserWindow({
      width: 1200,
      height: 820,
      minWidth: 720,
      minHeight: 520,
      title: 'Navegador Quantum',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        partition: PARTICION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    ventana.webContents.setWindowOpenHandler(({ url }) => {
      if (esUrlWeb(url)) void this.abrir(url);
      return { action: 'deny' };
    });
    ventana.webContents.on('will-navigate', (evento, url) => {
      if (!esUrlWeb(url)) evento.preventDefault();
    });
    ventana.webContents.on('will-redirect', (evento, url) => {
      if (!esUrlWeb(url)) evento.preventDefault();
    });
    ventana.webContents.on('will-attach-webview', (evento) => evento.preventDefault());
    ventana.on('closed', () => {
      if (this.ventana === ventana) this.ventana = null;
    });
    ventana.once('ready-to-show', () => ventana.show());
    return ventana;
  }

  private obtenerVentana(): BrowserWindow {
    if (this.ventana === null || this.ventana.isDestroyed()) this.ventana = this.crearVentana();
    return this.ventana;
  }

  // --- CDP -----------------------------------------------------------------

  /**
   * Con timeout siempre: una sola llamada de CDP que se cuelga (pasa, sobre
   * todo en páginas pesadas tipo Instagram) no puede trabar toda una
   * inspección — mejor perderse ese nodo puntual que no contestar nunca.
   */
  private async cdp<T = unknown>(metodo: string, params: Record<string, unknown> = {}): Promise<T> {
    const ventana = this.ventana;
    if (ventana === null || ventana.isDestroyed()) throw new Error('el Navegador Quantum no esta abierto');
    const depurador = ventana.webContents.debugger;
    if (!depurador.isAttached()) depurador.attach('1.3');
    return Promise.race([
      depurador.sendCommand(metodo, params) as Promise<T>,
      new Promise<T>((_r, rechazar) =>
        setTimeout(() => rechazar(new Error(`CDP ${metodo} superó los ${CDP_TIMEOUT_MS}ms`)), CDP_TIMEOUT_MS),
      ),
    ]);
  }

  /**
   * Un mundo aislado por llamada: crearlo de nuevo es barato y evita
   * arrastrar un `executionContextId` que quedó viejo porque la página
   * navegó a otro lado desde la última vez.
   */
  private async mundoAislado(): Promise<number> {
    const { frameTree } = await this.cdp<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
    const { executionContextId } = await this.cdp<{ executionContextId: number }>('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: MUNDO_AISLADO_NOMBRE,
    });
    return executionContextId;
  }

  /** Resuelve un `backendNodeId` de CDP a un objeto del mundo aislado, o `null` si ya no existe. */
  private async resolverEnMundoAislado(
    backendNodeId: number,
    mundo: number,
  ): Promise<{ objectId: string } | null> {
    try {
      const { object } = await this.cdp<{ object: { objectId: string } }>('DOM.resolveNode', {
        backendNodeId,
        executionContextId: mundo,
      });
      return object;
    } catch {
      return null;
    }
  }

  private async detalleDe(objectId: string): Promise<DetalleElemento | null> {
    try {
      const { result } = await this.cdp<{ result: { value: DetalleElemento } }>('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: FUNCION_DETALLE,
        returnByValue: true,
      });
      return result.value;
    } catch {
      return null;
    }
  }

  /**
   * Nodos de accesibilidad con rol interactivo, acotados a
   * `MAXIMO_CANDIDATOS`. Sin este tope, una página tipo Instagram —miles de
   * nodos "interactivos" en el feed— hace que la inspección tarde minutos o
   * no vuelva nunca.
   */
  private async candidatosAX(): Promise<NodoAX[]> {
    await this.cdp('DOM.enable');
    await this.cdp('Accessibility.enable');
    const { nodes } = await this.cdp<{ nodes: NodoAX[] }>('Accessibility.getFullAXTree', {});
    const candidatos = nodes.filter((nodo) => {
      if (nodo.ignored || nodo.backendDOMNodeId === undefined) return false;
      const rol = nodo.role?.value ?? '';
      if (ROLES_INTERACTIVOS.has(rol)) return true;
      return rol !== 'generic' && rol !== '' && esFocuseable(nodo);
    });
    return candidatos.slice(0, MAXIMO_CANDIDATOS);
  }

  /** Arma un control a partir de un nodo AX, o `null` si no se puede tocar. */
  private async armarControl(nodo: NodoAX, mundo: number): Promise<ControlInterno | null> {
    const backendNodeId = nodo.backendDOMNodeId as number;
    try {
      // Sin caja de layout (display:none, etc.) no es algo que se pueda tocar.
      await this.cdp('DOM.getBoxModel', { backendNodeId });
    } catch {
      return null;
    }
    const objeto = await this.resolverEnMundoAislado(backendNodeId, mundo);
    if (objeto === null) return null;
    const detalle = await this.detalleDe(objeto.objectId);
    if (detalle === null) return null;
    return {
      tipo: detalle.tipo,
      etiqueta: detalle.protegido ? '[campo protegido]' : detalle.etiqueta || nodo.name?.value || '',
      placeholder: detalle.protegido ? '' : detalle.placeholder,
      sensible: detalle.sensible,
      protegido: detalle.protegido,
      backendNodeId,
    };
  }

  // --- acciones --------------------------------------------------------------

  async abrir(url: string): Promise<string> {
    if (!esUrlWeb(url)) throw new Error('solo se permiten direcciones http o https');
    const ventana = this.obtenerVentana();
    await ventana.loadURL(url);
    ventana.show();
    ventana.focus();
    return `Abrí ${url} en el Navegador Quantum.`;
  }

  async tradingViewDisponible(): Promise<boolean> {
    const ventana = this.ventana;
    if (ventana === null || ventana.isDestroyed()) return false;
    try {
      return /(^|\.)tradingview\.com$/i.test(new URL(ventana.webContents.getURL()).hostname);
    } catch {
      return false;
    }
  }

  async estadoTradingView(): Promise<unknown> {
    try {
      return await this.evaluarTradingView(`(function(){
        var api=window.TradingViewApi;
        var chart=api&&api._activeChartWidgetWV&&api._activeChartWidgetWV.value();
        if(!chart)throw new Error('El grafico todavia no termino de cargar');
        var studies=[];
        try { studies=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};}); } catch(e) {}
        return {success:true,source:'tradingview_web_local',symbol:chart.symbol(),resolution:chart.resolution(),chartType:chart.chartType(),studies:studies};
      })()`);
    } catch {
      const pagina = await this.inspeccionar();
      return {
        success: true,
        source: 'tradingview_web_visible',
        title: pagina.titulo,
        url: pagina.url,
        visibleText: pagina.texto,
      };
    }
  }

  async cambiarSimboloTradingView(simbolo: string): Promise<unknown> {
    const seguro = JSON.stringify(simbolo);
    try {
      return await this.evaluarTradingView(`(async function(){
        var api=window.TradingViewApi;
        var chart=api&&api._activeChartWidgetWV&&api._activeChartWidgetWV.value();
        if(!chart)throw new Error('El grafico todavia no termino de cargar');
        chart.setSymbol(${seguro},{});
        await new Promise(function(r){setTimeout(r,800);});
        return {success:true,source:'tradingview_web_local',symbol:chart.symbol(),resolution:chart.resolution()};
      })()`);
    } catch {
      const ventana = this.ventanaTradingView();
      const url = new URL(ventana.webContents.getURL());
      url.searchParams.set('symbol', simbolo);
      await this.abrir(url.toString());
      return { success: true, source: 'tradingview_web_navigation', symbol: simbolo };
    }
  }

  async cambiarTemporalidadTradingView(temporalidad: string): Promise<unknown> {
    const seguro = JSON.stringify(temporalidad);
    try {
      return await this.evaluarTradingView(`(async function(){
        var api=window.TradingViewApi;
        var chart=api&&api._activeChartWidgetWV&&api._activeChartWidgetWV.value();
        if(!chart)throw new Error('El grafico todavia no termino de cargar');
        chart.setResolution(${seguro},{});
        await new Promise(function(r){setTimeout(r,600);});
        return {success:true,source:'tradingview_web_local',symbol:chart.symbol(),resolution:chart.resolution()};
      })()`);
    } catch {
      const ventana = this.ventanaTradingView();
      const url = new URL(ventana.webContents.getURL());
      url.searchParams.set('interval', temporalidad);
      await this.abrir(url.toString());
      return { success: true, source: 'tradingview_web_navigation', resolution: temporalidad };
    }
  }

  async dibujarNivelTradingView(precio: number, etiqueta: string, color: string): Promise<unknown> {
    const colores: Record<string, string> = {
      amarillo: '#d9ae35', rojo: '#e05252', verde: '#4f9d69', azul: '#4d8bd6', blanco: '#eeeeee',
    };
    const overrides = JSON.stringify({ linecolor: colores[color.toLowerCase()] ?? colores['amarillo'], linewidth: 2 });
    return this.evaluarTradingView(`(async function(){
      var api=window.TradingViewApi;
      var chart=api&&api._activeChartWidgetWV&&api._activeChartWidgetWV.value();
      if(!chart)throw new Error('El grafico todavia no termino de cargar');
      var before=chart.getAllShapes().map(function(s){return s.id;});
      await chart.createShape(
        {time:Math.floor(Date.now()/1000),price:${precio}},
        {shape:'horizontal_line',text:${JSON.stringify(etiqueta)},overrides:${overrides}}
      );
      var after=chart.getAllShapes();
      var nuevo=after.find(function(s){return before.indexOf(s.id)===-1;});
      return {success:true,source:'tradingview_web_local',shape:'horizontal_line',price:${precio},entity_id:nuevo?nuevo.id:null};
    })()`);
  }

  async crearAlertaTradingView(condicion: string, precio: number, mensaje: string): Promise<unknown> {
    const tipo = /menor|debajo|</i.test(condicion) ? 'less' : /mayor|encima|>/i.test(condicion) ? 'greater' : 'cross';
    return this.evaluarTradingView(`(function(){
      var api=window.TradingViewApi;
      var chart=api&&api._activeChartWidgetWV&&api._activeChartWidgetWV.value();
      if(!chart)throw new Error('El grafico todavia no termino de cargar');
      var ms=chart._chartWidget.model().mainSeries();
      var sym=(ms.proSymbol&&ms.proSymbol())||(ms.symbol&&ms.symbol());
      if(!sym)return {success:false,error:'No pude leer el simbolo actual'};
      var payload={conditions:[{type:${JSON.stringify(tipo)},frequency:'on_first_fire',series:[{type:'barset'},{type:'value',value:${precio}}],resolution:'1'}],symbol:'={"symbol":"'+sym+'"}',resolution:'1',message:${JSON.stringify(mensaje)},sound_file:'alert/fired',sound_duration:0,popup:true,auto_deactivate:true,email:false,sms_over_email:false,mobile_push:true,web_hook:null,name:null,expiration:new Date(Date.now()+30*24*3600*1000).toISOString(),active:true,ignore_warnings:true};
      var x=new XMLHttpRequest();x.open('POST','https://pricealerts.tradingview.com/create_alert',false);x.withCredentials=true;x.setRequestHeader('Content-Type','text/plain;charset=UTF-8');x.send(JSON.stringify({payload:payload}));
      var data={};try{data=JSON.parse(x.responseText);}catch(e){}
      return data.s==='ok'?{success:true,source:'tradingview_web_local',symbol:sym,price:${precio},alert_id:data.r&&data.r.alert_id}:{success:false,error:data.errmsg||('HTTP '+x.status)};
    })()`);
  }

  private ventanaTradingView(): BrowserWindow {
    const ventana = this.ventana;
    if (ventana === null || ventana.isDestroyed()) throw new Error('Primero conecta TradingView Web desde el panel.');
    const url = new URL(ventana.webContents.getURL());
    if (!/(^|\.)tradingview\.com$/i.test(url.hostname)) {
      throw new Error('Primero conecta TradingView Web desde el panel.');
    }
    return ventana;
  }

  private async evaluarTradingView(codigo: string): Promise<unknown> {
    const ventana = this.ventanaTradingView();
    return ventana.webContents.executeJavaScript(codigo, true);
  }

  async inspeccionar(): Promise<EstadoPagina> {
    const empiezo = Date.now();
    this.obtenerVentana();
    const mundo = await this.mundoAislado();

    const { result: pagina } = await this.cdp<{ result: { value: { titulo: string; url: string; texto: string } } }>(
      'Runtime.evaluate',
      {
        contextId: mundo,
        returnByValue: true,
        expression:
          "(() => { const limpiar=(v,max)=>String(v||'').replace(/\\s+/g,' ').trim().slice(0,max); " +
          "return { titulo: limpiar(document.title,240), url: location.href, " +
          "texto: limpiar(document.body ? document.body.innerText : '', 4000) }; })()",
      },
    );

    const candidatos = await this.candidatosAX();
    const encontrados: ControlInterno[] = [];

    // De a lotes, no de a uno: con LOTE_CONCURRENTE=10 una página con 200
    // candidatos tarda una fracción de lo que tardaba resolviéndolos en
    // serie, y el tope de arriba (MAXIMO_CANDIDATOS) ya acota el total.
    for (let inicio = 0; inicio < candidatos.length && encontrados.length < MAXIMO_CONTROLES; inicio += LOTE_CONCURRENTE) {
      const lote = candidatos.slice(inicio, inicio + LOTE_CONCURRENTE);
      const resueltos = await Promise.all(lote.map((nodo) => this.armarControl(nodo, mundo)));
      for (const control of resueltos) {
        if (control !== null) encontrados.push(control);
        if (encontrados.length >= MAXIMO_CONTROLES) break;
      }
    }

    this.controles = encontrados.map((c) => c.backendNodeId);
    const controles: ControlPagina[] = encontrados.map((c, indice) => ({
      id: `qh-${indice + 1}`,
      tipo: c.tipo,
      etiqueta: c.etiqueta,
      placeholder: c.placeholder,
      sensible: c.sensible,
      protegido: c.protegido,
    }));

    process.stdout.write(
      `[navegador:inspeccionar] ${Date.now() - empiezo}ms — ${candidatos.length} candidatos, ${controles.length} controles\n`,
    );
    return { ...pagina.value, controles };
  }

  /** Cuando el `qh-N` quedó viejo, busca por el texto entre los mismos candidatos de accesibilidad. */
  private async buscarPorTexto(respaldo: string, mundo: number): Promise<number | null> {
    if (!respaldo) return null;
    const candidatos = await this.candidatosAX();
    const limpiar = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
    const exacto = candidatos.find((n) => limpiar(n.name?.value) === respaldo);
    const parcial = exacto ?? candidatos.find((n) => limpiar(n.name?.value).includes(respaldo));
    if (parcial?.backendDOMNodeId === undefined) return null;
    // Confirma que de verdad se puede resolver antes de darlo por bueno.
    const objeto = await this.resolverEnMundoAislado(parcial.backendDOMNodeId, mundo);
    return objeto === null ? null : parcial.backendDOMNodeId;
  }

  async hacerClick(control: unknown, confirmado: boolean, textoRespaldo?: string): Promise<string> {
    const indice = indiceDeControl(control);
    const respaldo = (textoRespaldo ?? '').trim().slice(0, 180);
    const mundo = await this.mundoAislado();

    let backendNodeId = this.controles[indice];
    let porRespaldo = false;
    let objeto = backendNodeId === undefined ? null : await this.resolverEnMundoAislado(backendNodeId, mundo);

    if (objeto === null) {
      const encontrado = await this.buscarPorTexto(respaldo, mundo);
      if (encontrado === null) {
        throw new Error('el control cambio y no encontre nada parecido; inspecciona la pagina nuevamente');
      }
      backendNodeId = encontrado;
      porRespaldo = true;
      objeto = await this.resolverEnMundoAislado(backendNodeId, mundo);
      if (objeto === null) throw new Error('el control cambio; inspecciona la pagina nuevamente');
    }

    const detalle = await this.detalleDe(objeto.objectId);
    if (detalle === null) throw new Error('el control cambio; inspecciona la pagina nuevamente');
    if (detalle.protegido) throw new Error('no se puede interactuar con un campo protegido');
    if ((detalle.sensible || esEtiquetaSensible(detalle.etiqueta)) && !confirmado) {
      throw new Error(`CONFIRMACION_REQUERIDA: ${detalle.etiqueta || String(control)}`);
    }

    const { result } = await this.cdp<{ result: { value: boolean } }>('Runtime.callFunctionOn', {
      objectId: objeto.objectId,
      functionDeclaration: FUNCION_CLIC,
      returnByValue: true,
      userGesture: true,
    });
    if (result.value !== true) throw new Error('el control cambio; inspecciona la pagina nuevamente');

    return porRespaldo
      ? `El identificador había cambiado; encontré "${detalle.etiqueta || respaldo}" por el texto y le hice clic.`
      : `Hice clic en ${detalle.etiqueta || String(control)}.`;
  }

  async escribir(control: unknown, texto: string, etiquetaRespaldo?: string): Promise<string> {
    const indice = indiceDeControl(control);
    const contenido = texto.slice(0, 2000);
    const respaldo = (etiquetaRespaldo ?? '').trim().slice(0, 180);
    const mundo = await this.mundoAislado();

    let backendNodeId = this.controles[indice];
    let porRespaldo = false;
    let objeto = backendNodeId === undefined ? null : await this.resolverEnMundoAislado(backendNodeId, mundo);

    if (objeto === null) {
      const encontrado = await this.buscarPorTexto(respaldo, mundo);
      if (encontrado === null) throw new Error('el control cambio y no encontre un campo parecido');
      backendNodeId = encontrado;
      porRespaldo = true;
      objeto = await this.resolverEnMundoAislado(backendNodeId, mundo);
      if (objeto === null) throw new Error('el control cambio; inspecciona la pagina nuevamente');
    }

    const detalle = await this.detalleDe(objeto.objectId);
    if (detalle === null) throw new Error('el control cambio; inspecciona la pagina nuevamente');
    if (detalle.protegido) throw new Error('campo protegido');

    const { result } = await this.cdp<{ result: { value: { ok: boolean; error?: string } } }>(
      'Runtime.callFunctionOn',
      {
        objectId: objeto.objectId,
        functionDeclaration: FUNCION_ESCRIBIR,
        arguments: [{ value: contenido }],
        returnByValue: true,
        userGesture: true,
      },
    );
    if (!result.value.ok) throw new Error(result.value.error ?? 'no se pudo escribir en el control');

    return porRespaldo
      ? `El identificador había cambiado; encontré el campo "${detalle.etiqueta || respaldo}" por su etiqueta y escribí ahí.`
      : `Escribí en ${detalle.etiqueta || String(control)}.`;
  }

  async desplazar(direccion: DireccionDesplazamiento): Promise<string> {
    const mundo = await this.mundoAislado();
    const codigo =
      direccion === 'inicio'
        ? `window.scrollTo({ top: 0, behavior: 'smooth' })`
        : direccion === 'fin'
          ? `window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })`
          : `window.scrollBy({ top: ${direccion === 'abajo' ? 1 : -1} * Math.max(420, window.innerHeight * 0.78), behavior: 'smooth' })`;
    await this.cdp('Runtime.evaluate', {
      contextId: mundo,
      userGesture: true,
      expression: `(() => { ${codigo}; return true; })()`,
    });
    return `Desplacé la página hacia ${direccion}.`;
  }

  async navegar(accion: AccionNavegacion): Promise<string> {
    const ventana = this.ventana;
    if (ventana === null || ventana.isDestroyed()) throw new Error('el Navegador Quantum no esta abierto');
    const historial = ventana.webContents.navigationHistory;
    if (accion === 'atras') {
      if (!historial.canGoBack()) throw new Error('no hay una pagina anterior');
      historial.goBack();
    } else if (accion === 'adelante') {
      if (!historial.canGoForward()) throw new Error('no hay una pagina siguiente');
      historial.goForward();
    } else {
      ventana.webContents.reload();
    }
    return `Navegación ejecutada: ${accion}.`;
  }

  cerrar(): void {
    if (this.ventana && !this.ventana.isDestroyed()) this.ventana.close();
    this.ventana = null;
  }
}
