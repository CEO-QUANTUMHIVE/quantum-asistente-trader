import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';
import { ObjetivoCdp } from '../cdp/tipos.js';

export type EvaluarWorkspace = (expression: string, awaitPromise?: boolean) => Promise<unknown>;
export type ReconectarWorkspace = (targetId: string) => Promise<void>;

type ClienteEntrada = Pick<ClienteCdp, 'enviar'>;
type ObjetivoWorkspace = ObjetivoCdp & { id?: string; title?: string };
type InformacionWatchlist = { id: string; name?: string; symbols: string[] };

const NOMBRES_LAYOUT: Record<string, string> = {
  s: '1 chart',
  '2h': '2 horizontal',
  '2v': '2 vertical',
  '2-1': '2 top, 1 bottom',
  '1-2': '1 top, 2 bottom',
  '3h': '3 horizontal',
  '3v': '3 vertical',
  '3s': '3 custom',
  '4': '2x2 grid',
  '4h': '4 horizontal',
  '4v': '4 vertical',
  '4s': '4 custom',
  '6': '6 charts',
  '8': '8 charts',
  '10': '10 charts',
  '12': '12 charts',
  '14': '14 charts',
  '16': '16 charts',
};

const BOTON_WATCHLIST = `(document.querySelector('[data-name="base-watchlist-widget-button"]')
  || document.querySelector('[aria-label="Watchlist, details, and news"]')
  || document.querySelector('[aria-label^="Watchlist"]'))`;

const esperar = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

async function obtenerObjetivos(fetchImpl: typeof fetch): Promise<ObjetivoWorkspace[]> {
  const respuesta = await fetchImpl('http://127.0.0.1:9222/json/list');
  if (!respuesta.ok) throw new Error(`TradingView no expuso la lista CDP (HTTP ${respuesta.status}).`);
  return respuesta.json() as Promise<ObjetivoWorkspace[]>;
}

function clienteParaObjetivo(objetivo: ObjetivoWorkspace, fetchImpl: typeof fetch): ClienteCdp {
  return new ClienteCdp(
    objetivo.title || objetivo.url || objetivo.id || 'objetivo CDP',
    (objetivos) => objetivos.find((candidato) =>
      candidato.webSocketDebuggerUrl === objetivo.webSocketDebuggerUrl
      || (objetivo.id !== undefined && (candidato as ObjetivoWorkspace).id === objetivo.id),
    ) ?? null,
    fetchImpl,
  );
}

async function conShell<T>(fetchImpl: typeof fetch, tarea: (evaluar: EvaluarWorkspace) => Promise<T>): Promise<T> {
  const objetivos = await obtenerObjetivos(fetchImpl);
  const candidatos = objetivos.filter((objetivo) => objetivo.type === 'page' && /\/window\/index\.html/i.test(objetivo.url || ''));

  for (const candidato of candidatos) {
    const cliente = clienteParaObjetivo(candidato, fetchImpl);
    try {
      const tieneTabs = await evaluarEnCliente(cliente, `!!document.querySelector('.tabs-container .tab')`);
      if (tieneTabs) return await tarea((expression, awaitPromise = false) => evaluarEnCliente(cliente, expression, awaitPromise));
    } catch {
      // TradingView puede publicar shells auxiliares que desaparecen durante el sondeo.
    } finally {
      cliente.cerrar();
    }
  }

  throw new Error('No encontré la ventana shell de TradingView que contiene la barra de pestañas.');
}

async function conObjetivo<T>(
  fetchImpl: typeof fetch,
  objetivo: ObjetivoWorkspace,
  tarea: (evaluar: EvaluarWorkspace) => Promise<T>,
): Promise<T> {
  const cliente = clienteParaObjetivo(objetivo, fetchImpl);
  try {
    return await tarea((expression, awaitPromise = false) => evaluarEnCliente(cliente, expression, awaitPromise));
  } finally {
    cliente.cerrar();
  }
}

async function objetivoVisible(fetchImpl: typeof fetch, objetivo: ObjetivoWorkspace): Promise<boolean> {
  try {
    return await conObjetivo(fetchImpl, objetivo, async (evaluar) =>
      (await evaluar('document.visibilityState')) === 'visible',
    );
  } catch {
    return false;
  }
}

async function landingAbierta(fetchImpl: typeof fetch): Promise<ObjetivoWorkspace | null> {
  const objetivos = await obtenerObjetivos(fetchImpl);
  return objetivos.find((objetivo) => objetivo.type === 'page' && objetivo.title === 'New tab') ?? null;
}

export async function tabList(fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const objetivos = await obtenerObjetivos(fetchImpl);
  const tabs = objetivos
    .filter((objetivo) => objetivo.type === 'page' && (/tradingview\.com\/chart/i.test(objetivo.url || '') || objetivo.title === 'New tab'))
    .map((objetivo, index) => ({
      index,
      id: objetivo.id,
      title: (objetivo.title || '').replace(/^Live stock.*charts on /, ''),
      url: objetivo.url,
      chart_id: objetivo.url?.match(/\/chart\/([^/?]+)/)?.[1] || null,
      is_chart: /tradingview\.com\/chart/i.test(objetivo.url || ''),
    }));
  return { success: true, tab_count: tabs.length, tabs };
}

export async function tabNew(
  opciones: { layout?: string; name?: string } = {},
  fetchImpl: typeof fetch = fetch,
  reconectarA?: ReconectarWorkspace,
): Promise<unknown> {
  let landing = await landingAbierta(fetchImpl);
  let conteos: { before: number; after: number } | null = null;

  if (!landing) {
    conteos = await conShell(fetchImpl, async (evaluar) => {
      const before = Number(await evaluar(`document.querySelectorAll('.tabs-container .tab').length`));
      const clicked = await evaluar(`(function(){
        var btn=document.querySelector('[class*="create-new-tab"]');
        if(!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!clicked) throw new Error('No encontré el botón de pestaña nueva en la ventana shell.');
      await esperar(1500);
      const after = Number(await evaluar(`document.querySelectorAll('.tabs-container .tab').length`));
      if (after <= before) throw new Error('TradingView recibió el clic pero no creó una pestaña nueva.');
      return { before, after };
    });
    landing = await landingAbierta(fetchImpl);
  }

  if (!opciones.layout) {
    const estado = await tabList(fetchImpl) as { tab_count: number };
    const verificado = conteos ? conteos.after > conteos.before : Boolean(landing);
    return {
      success: verificado,
      verified: verificado,
      action: 'new_tab_opened',
      note: 'La pestaña quedó en el selector de layouts.',
      ...estado,
    };
  }

  if (!landing?.id) throw new Error('La pestaña nueva abrió, pero no apareció su objetivo CDP.');

  const antes = await obtenerObjetivos(fetchImpl);
  const idsChart = new Set(
    antes.filter((objetivo) => objetivo.type === 'page' && /tradingview\.com\/chart/i.test(objetivo.url || ''))
      .map((objetivo) => objetivo.id),
  );
  const layoutPedido = opciones.layout.trim();
  const crearNuevo = layoutPedido.toLowerCase() === 'new';
  const nombreLayout = opciones.name || 'New layout';

  const elegido = await conObjetivo(fetchImpl, landing, async (evaluar) => {
    if (crearNuevo) {
      await evaluar(`(function(){var b=document.querySelector('.create-new-layout-button');if(b)b.click();})()`);
      await esperar(700);
      const llenado = await evaluar(`(function(){
        var inp=document.querySelector('input[placeholder="My layout"]');
        if(!inp){var dlg=document.querySelector('[class*="dialog"], [role="dialog"]');if(dlg)inp=dlg.querySelector('input');}
        if(!inp)return 'no-dialog-input';
        var setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
        setter.call(inp,${JSON.stringify(nombreLayout)});
        inp.dispatchEvent(new Event('input',{bubbles:true}));
        return 'filled';
      })()`);
      if (llenado !== 'filled') throw new Error(`El diálogo de layout no abrió como esperaba (${String(llenado)}).`);
      await esperar(400);
      const creado = await evaluar(`(function(){
        var scope=document.querySelector('[class*="dialog"], [role="dialog"]')||document;
        var btns=scope.querySelectorAll('button');
        for(var i=0;i<btns.length;i++){
          var t=(btns[i].textContent||'').trim().toLowerCase();
          if(t==='create'&&!btns[i].disabled){btns[i].click();return true;}
        }
        return false;
      })()`);
      if (!creado) throw new Error('No encontré el botón Create habilitado en el diálogo de layout.');
      return nombreLayout;
    }

    const buscarYClicar = `(function(){
      var q=${JSON.stringify(layoutPedido.toLowerCase())};
      var items=document.querySelectorAll('.layout-list-item');
      for(var i=0;i<items.length;i++){
        var t=items[i].querySelector('.layout-list-item-title');
        if(t&&t.textContent.trim().toLowerCase().indexOf(q)!==-1){items[i].click();return t.textContent.trim();}
      }
      return null;
    })()`;
    let titulo = await evaluar(buscarYClicar);
    if (!titulo) {
      await evaluar(`(function(){var b=document.querySelector('.layout-list-expand-button');if(b)b.click();})()`);
      await esperar(800);
      titulo = await evaluar(buscarYClicar);
    }
    return titulo;
  });

  if (!elegido) throw new Error(`No encontré un layout que coincida con "${layoutPedido}".`);

  let chart: ObjetivoWorkspace | null = null;
  for (let intento = 0; intento < 30; intento += 1) {
    await esperar(500);
    const objetivos = await obtenerObjetivos(fetchImpl);
    chart = objetivos.find((objetivo) =>
      objetivo.type === 'page'
      && /tradingview\.com\/chart/i.test(objetivo.url || '')
      && !idsChart.has(objetivo.id),
    ) ?? objetivos.find((objetivo) =>
      objetivo.id === landing?.id && /tradingview\.com\/chart/i.test(objetivo.url || ''),
    ) ?? null;
    if (chart) break;
  }
  if (!chart?.id) throw new Error(`TradingView eligió "${String(elegido)}", pero no apareció el gráfico nuevo.`);

  await esperar(2000);
  if (reconectarA) await reconectarA(chart.id);
  return {
    success: true,
    verified: true,
    action: crearNuevo ? 'new_layout_created' : 'layout_opened_in_new_tab',
    layout: elegido,
    chart_id: chart.url?.match(/\/chart\/([^/?]+)/)?.[1] || null,
    target_id: chart.id,
    reattached: Boolean(reconectarA),
  };
}

export async function tabClose(fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const before = await conShell(fetchImpl, async (evaluar) =>
    Number(await evaluar(`document.querySelectorAll('.tabs-container .tab').length`)),
  );
  if (before <= 1) throw new Error('No se puede cerrar la última pestaña de TradingView.');

  const after = await conShell(fetchImpl, async (evaluar) => {
    const clicked = await evaluar(`(function(){
      var active=document.querySelector('.tabs-container .tab.active')||document.querySelectorAll('.tabs-container .tab')[0];
      if(!active)return false;
      active.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
      var close=active.querySelector('[class*="close"] button')||active.querySelector('button[class*="close"]')||active.querySelector('[class*="close"]');
      if(!close)return false;
      close.click();
      return true;
    })()`);
    if (!clicked) throw new Error('No encontré el botón de cerrar en la pestaña activa.');
    await esperar(1000);
    return Number(await evaluar(`document.querySelectorAll('.tabs-container .tab').length`));
  });
  const verificado = after < before;
  return { success: verificado, verified: verificado, action: 'tab_closed', tabs_before: before, tabs_after: after };
}

export async function tabSwitch(
  indice: number,
  reconectarA: ReconectarWorkspace,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const estado = await tabList(fetchImpl) as {
    tab_count: number;
    tabs: Array<{ id?: string; chart_id?: string | null }>;
  };
  const idx = Number(indice);
  if (!Number.isInteger(idx) || idx < 0 || idx >= estado.tab_count) {
    throw new Error(`Índice de pestaña ${indice} fuera de rango (${estado.tab_count} pestañas).`);
  }
  const objetivo = (await obtenerObjetivos(fetchImpl)).find((item) => item.id === estado.tabs[idx]?.id);
  if (!objetivo?.id) throw new Error(`La pestaña ${idx} no expuso un objetivo CDP identificable.`);

  if (!(await objetivoVisible(fetchImpl, objetivo))) {
    const clicked = await conShell(fetchImpl, async (evaluar) => {
      const cantidad = Number(await evaluar(`document.querySelectorAll('.tabs-container .tab').length`));
      const orden = [...new Set([Math.min(idx, cantidad - 1), ...Array.from({ length: cantidad }, (_, k) => k)])];
      for (const candidato of orden) {
        await evaluar(`document.querySelectorAll('.tabs-container .tab')[${candidato}].click()`);
        await esperar(400);
        if (await objetivoVisible(fetchImpl, objetivo)) return candidato;
      }
      return null;
    });
    if (clicked === null) throw new Error(`La pestaña ${idx} recibió clics, pero nunca quedó visible.`);
  }

  await reconectarA(objetivo.id);
  const verificado = await objetivoVisible(fetchImpl, objetivo);
  return {
    success: verificado,
    verified: verificado,
    action: 'switched',
    index: idx,
    tab_id: objetivo.id,
    chart_id: estado.tabs[idx]?.chart_id ?? null,
    visually_switched: verificado,
  };
}

export async function paneList(evaluar: EvaluarWorkspace): Promise<unknown> {
  const resultado = await evaluar(`(function(){
    var cwc=window.TradingViewApi._chartWidgetCollection;
    var layoutType=cwc._layoutType;
    if(typeof layoutType==='object'&&layoutType&&typeof layoutType.value==='function')layoutType=layoutType.value();
    var count=cwc.inlineChartsCount;
    if(typeof count==='object'&&count&&typeof count.value==='function')count=count.value();
    var all=cwc.getAll();
    var panes=[];
    for(var i=0;i<all.length;i++){
      try{
        var model=all[i].model?all[i].model():null;
        var mainSeries=model?model.mainSeries():null;
        panes.push({index:i,symbol:mainSeries?mainSeries.symbol():'unknown',resolution:mainSeries?mainSeries.interval()||null:null});
      }catch(e){panes.push({index:i,error:e.message});}
    }
    var activeChart=window.TradingViewApi._activeChartWidgetWV.value();
    var activeIndex=null;
    for(var j=0;j<all.length;j++){
      try{if(all[j].model&&activeChart._chartWidget&&all[j]===activeChart._chartWidget){activeIndex=j;break;}}catch(e){}
    }
    return {layout:layoutType,chart_count:count,active_index:activeIndex,panes:panes};
  })()` ) as { layout?: string; chart_count?: number; active_index?: number | null; panes?: unknown[] };
  return {
    success: true,
    layout: resultado.layout,
    layout_name: resultado.layout ? NOMBRES_LAYOUT[resultado.layout] || resultado.layout : resultado.layout,
    chart_count: resultado.chart_count,
    active_index: resultado.active_index,
    panes: resultado.panes,
  };
}

export async function paneSetLayout(evaluar: EvaluarWorkspace, layout: string): Promise<unknown> {
  const codigo = layout.toLowerCase().replace(/\s+/g, '');
  const alias: Record<string, string> = {
    single: 's', '1': 's', '1x1': 's', '2x1': '2h', '1x2': '2v',
    '2x2': '4', grid: '4', quad: '4', '3x1': '3h', '1x3': '3v',
  };
  const resuelto = alias[codigo] || codigo;
  if (!NOMBRES_LAYOUT[resuelto]) {
    throw new Error(`Layout desconocido "${layout}". Disponibles: ${Object.keys(NOMBRES_LAYOUT).join(', ')}.`);
  }
  await evaluar(`window.TradingViewApi._chartWidgetCollection.setLayout(${JSON.stringify(resuelto)})`, true);
  await esperar(500);
  const estado = await paneList(evaluar) as { layout?: string; chart_count?: number; panes?: unknown[] };
  const verificado = estado.layout === resuelto;
  return {
    success: verificado,
    verified: verificado,
    layout: resuelto,
    layout_name: NOMBRES_LAYOUT[resuelto],
    chart_count: estado.chart_count,
    panes: estado.panes,
  };
}

export async function paneFocus(evaluar: EvaluarWorkspace, index: number): Promise<unknown> {
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0) throw new Error('El índice de panel debe ser un entero no negativo.');
  const resultado = await evaluar(`(function(){
    var cwc=window.TradingViewApi._chartWidgetCollection;
    var all=cwc.getAll();
    if(${idx}>=all.length)return {error:'Pane index ${idx} out of range (have '+all.length+' panes)'};
    var chart=all[${idx}];
    if(chart._mainDiv)chart._mainDiv.click();
    return {focused:${idx},total:all.length};
  })()` ) as { error?: string; focused?: number; total?: number };
  if (resultado?.error) throw new Error(resultado.error);
  await esperar(300);
  const estado = await paneList(evaluar) as { active_index?: number | null };
  const verificado = estado.active_index === idx;
  return { success: verificado, verified: verificado, focused_index: idx, active_index: estado.active_index, total_panes: resultado.total };
}

export async function paneSetSymbol(evaluar: EvaluarWorkspace, index: number, symbol: string): Promise<unknown> {
  const foco = await paneFocus(evaluar, index) as { verified?: boolean };
  if (!foco.verified) throw new Error(`TradingView no confirmó el foco del panel ${index}.`);
  await esperar(300);
  const resultado = await evaluar(`(async function(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value();
    chart.setSymbol(${JSON.stringify(symbol)},{});
    await new Promise(function(resolve){setTimeout(resolve,500);});
    var actual=chart.symbol();
    var pedido=${JSON.stringify(symbol)};
    var barePedido=pedido.split(':').pop().toUpperCase();
    var bareActual=String(actual||'').split(':').pop().toUpperCase();
    return {actual:actual,verified:String(actual||'').toUpperCase()===pedido.toUpperCase()||bareActual===barePedido};
  })()`, true) as { actual?: string; verified?: boolean };
  return { success: Boolean(resultado.verified), verified: Boolean(resultado.verified), index, symbol, actual_symbol: resultado.actual };
}

async function asegurarWatchlistAbierta(evaluar: EvaluarWorkspace, maxWaitMs = 5000): Promise<{ opened: boolean }> {
  const estado = await evaluar(`(function(){
    var btn=${BOTON_WATCHLIST};
    if(!btn)return {error:'Watchlist button not found'};
    var pressed=btn.getAttribute('aria-pressed')==='true';
    var ready=!!(document.querySelector('[data-name="add-symbol-button"]')||document.querySelector('[class*="layout__area--right"] [data-symbol-full]'));
    if(!pressed||!ready){if(!pressed)btn.click();return {opened:!pressed};}
    return {opened:false,ready:true};
  })()` ) as { error?: string; opened?: boolean; ready?: boolean };
  if (estado.error) throw new Error(estado.error);
  if (estado.ready) return { opened: false };
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const ready = await evaluar(`!!(document.querySelector('[data-name="add-symbol-button"]')||document.querySelector('[class*="layout__area--right"] [data-symbol-full]'))`);
    if (ready) return { opened: Boolean(estado.opened) };
    await esperar(250);
  }
  throw new Error('El panel Watchlist no llegó a estar listo.');
}

async function informacionWatchlistActiva(evaluar: EvaluarWorkspace): Promise<InformacionWatchlist | null> {
  return evaluar(`(function(){
    var panel=document.querySelector('[class*="layout__area--right"]');
    if(!panel)return null;
    var rows=panel.querySelectorAll('[data-symbol-full]');
    if(!rows.length)return null;
    var row=rows[0];
    var reactKey=Object.keys(row).find(function(k){return k.indexOf('__reactFiber')===0;});
    if(!reactKey)return null;
    var fiber=row[reactKey],count=0;
    while(fiber&&count<45){
      if(fiber.memoizedProps&&fiber.memoizedProps.current&&fiber.memoizedProps.current.id){
        var cur=fiber.memoizedProps.current;
        return {id:cur.id,name:cur.name,symbols:cur.symbols||[]};
      }
      fiber=fiber.return;count++;
    }
    return null;
  })()` ) as Promise<InformacionWatchlist | null>;
}

export async function watchlistGet(evaluar: EvaluarWorkspace): Promise<unknown> {
  await asegurarWatchlistAbierta(evaluar);
  const datos = await evaluar(`(function(){
    function norm(t){return t.replace(/\\u2212/g,'-').trim();}
    var container=document.querySelector('[class*="layout__area--right"]');
    if(!container)return {symbols:[],source:'no_container'};
    var results=[],seen={};
    var symbolEls=container.querySelectorAll('[data-symbol-full]');
    for(var i=0;i<symbolEls.length;i++){
      var sym=symbolEls[i].getAttribute('data-symbol-full');
      if(!sym||seen[sym])continue;
      seen[sym]=true;
      var row=symbolEls[i].closest('[class*="row"]')||symbolEls[i].parentElement;
      var cells=row?row.querySelectorAll('[class*="cell"], [class*="column"]'):[];
      var texts=[];
      for(var j=0;j<cells.length;j++)texts.push(norm(cells[j].textContent));
      results.push({symbol:sym,last:texts[1]||null,change:texts[2]||null,change_percent:texts[3]||null,volume:texts[4]||null});
    }
    return {symbols:results,source:results.length?'dom_rows':'empty'};
  })()` ) as { symbols?: unknown[]; source?: string };
  const info = await informacionWatchlistActiva(evaluar);
  return {
    success: true,
    count: datos.symbols?.length || 0,
    source: datos.source || 'unknown',
    ...(info ? { list_id: info.id, list_name: info.name } : {}),
    symbols: datos.symbols || [],
  };
}

export async function watchlistAdd(
  evaluar: EvaluarWorkspace,
  cliente: ClienteEntrada,
  symbol: string,
): Promise<unknown> {
  await asegurarWatchlistAbierta(evaluar);
  const clic = await evaluar(`(function(){
    var btn=document.querySelector('[data-name="add-symbol-button"]')||document.querySelector('[aria-label="Add symbol"]')||document.querySelector('[aria-label*="Add symbol"]');
    if(!btn||btn.offsetParent===null)return {found:false};
    btn.click();return {found:true};
  })()` ) as { found?: boolean };
  if (!clic.found) throw new Error('No encontré el botón Add symbol del Watchlist.');
  await esperar(400);
  await cliente.enviar('Input.insertText', { text: symbol });
  await esperar(700);
  await cliente.enviar('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await cliente.enviar('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
  await esperar(400);
  await cliente.enviar('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cliente.enviar('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await esperar(400);
  const bare = symbol.split(':').pop()?.toUpperCase() || symbol.toUpperCase();
  const verificado = await evaluar(`(function(){
    var rows=document.querySelectorAll('[class*="layout__area--right"] [data-symbol-full]');
    for(var i=0;i<rows.length;i++){
      var s=rows[i].getAttribute('data-symbol-full')||'';
      if(s.toUpperCase()===${JSON.stringify(symbol.toUpperCase())}||s.split(':').pop().toUpperCase()===${JSON.stringify(bare)})return s;
    }
    return null;
  })()` );
  return { success: Boolean(verificado), verified: Boolean(verificado), symbol, added_as: verificado, action: verificado ? 'added' : 'not_verified' };
}

export async function watchlistAddBulk(
  evaluar: EvaluarWorkspace,
  cliente: ClienteEntrada,
  symbols: string[],
): Promise<unknown> {
  const resultados: Array<{ symbol: string; success: boolean; added_as?: unknown; error?: string }> = [];
  for (const symbol of symbols) {
    try {
      const resultado = await watchlistAdd(evaluar, cliente, symbol) as { success: boolean; added_as?: unknown };
      resultados.push({ symbol, success: resultado.success, added_as: resultado.added_as });
    } catch (error) {
      resultados.push({ symbol, success: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const agregados = resultados.filter((resultado) => resultado.success).length;
  return { success: agregados > 0, verified: agregados > 0, added: agregados, failed: resultados.length - agregados, results: resultados };
}

export async function watchlistRemove(evaluar: EvaluarWorkspace, symbols: string[]): Promise<unknown> {
  await asegurarWatchlistAbierta(evaluar);
  const info = await informacionWatchlistActiva(evaluar);
  if (!info) throw new Error('No pude leer los metadatos del Watchlist activo.');
  const aQuitar: string[] = [];
  const omitidos: string[] = [];
  for (const symbol of symbols) {
    if (symbol.includes(':')) {
      if (info.symbols.includes(symbol)) aQuitar.push(symbol);
      else omitidos.push(symbol);
    } else {
      const coincidencia = info.symbols.find((actual) => actual.split(':').pop()?.toUpperCase() === symbol.toUpperCase());
      if (coincidencia) aQuitar.push(coincidencia);
      else omitidos.push(symbol);
    }
  }
  if (!aQuitar.length) return { success: false, verified: true, removed: [], skipped: omitidos, error: 'No matching symbols in the active watchlist' };

  const respuesta = await evaluar(`fetch('https://www.tradingview.com/api/v1/symbols_list/custom/'+${JSON.stringify(info.id)}+'/remove/',{
    method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},
    body:JSON.stringify(${JSON.stringify(aQuitar)})
  }).then(function(r){return r.text().then(function(t){return {status:r.status,ok:r.ok,body:t.substring(0,300)};});})
    .catch(function(e){return {status:0,ok:false,body:String(e)};})`, true) as { status?: number; ok?: boolean; body?: string };
  if (!respuesta.ok) throw new Error(`La API del Watchlist rechazó la eliminación (HTTP ${respuesta.status}): ${respuesta.body}`);

  await evaluar(`(function(){var btn=${BOTON_WATCHLIST};if(btn)btn.click();})()`);
  await esperar(400);
  await evaluar(`(function(){var btn=${BOTON_WATCHLIST};if(btn)btn.click();})()`);
  let presentes = aQuitar;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await esperar(500);
    presentes = await evaluar(`(function(){
      var rows=document.querySelectorAll('[class*="layout__area--right"] [data-symbol-full]');
      var present={};
      for(var i=0;i<rows.length;i++)present[rows[i].getAttribute('data-symbol-full')]=true;
      return ${JSON.stringify(aQuitar)}.filter(function(s){return present[s];});
    })()` ) as string[] || [];
    if (!presentes.length) break;
  }
  const verificado = presentes.length === 0;
  return {
    success: verificado,
    verified: verificado,
    removed: verificado ? aQuitar : aQuitar.filter((symbol) => !presentes.includes(symbol)),
    still_present: presentes,
    skipped: omitidos,
    list_id: info.id,
    list_name: info.name,
    api: 'rest',
  };
}
