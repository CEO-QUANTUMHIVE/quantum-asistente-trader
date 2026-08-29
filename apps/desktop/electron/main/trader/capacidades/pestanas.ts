import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';
import { ObjetivoCdp } from '../cdp/tipos.js';
import WebSocket from 'ws';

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
  export async function listarPestanas(evaluarTabs: (expr: string) => Promise<unknown>): Promise<{ pestanas: Array<{ id: string; titulo: string; activa: boolean }> }> {
    const resultado = await evaluarTabs(`(function(){
      var tabs=Array.from(document.querySelectorAll('.tabs-container > .tab'));
      return tabs.map(function(t){
        var titulo=t.querySelector('.tab-title .title, .tab-title')?.textContent||'';
        return {id:t.id, titulo:titulo.trim(), activa:t.classList.contains('active')};
      });
    })()`) as Array<{ id: string; titulo: string; activa: boolean }>;
    return { pestanas: resultado };
  }

export async function cambiarPestana(evaluarTabs: (expr: string) => Promise<unknown>, id: string): Promise<unknown> {
    return evaluarTabs(`(function(){
      var tab=document.getElementById(${JSON.stringify(id)});
      if(!tab) return {success:false,error:'No encontré esa pestaña. Volvé a listar las pestañas.'};
      tab.click();
      return {success:true,id:${JSON.stringify(id)}};
    })()`);
  }

export async function nuevaPestana(evaluarTabs: (expr: string) => Promise<unknown>, fetchImpl: typeof fetch): Promise<unknown> {
    // 1. Abrir la tab nueva
    const resultado = await evaluarTabs(`(function(){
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
      const respuesta = await fetchImpl('http://127.0.0.1:9222/json/list', {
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

export async function cerrarPestana(evaluarTabs: (expr: string) => Promise<unknown>, id: string): Promise<unknown> {
    return evaluarTabs(`(function(){
      var tab=document.getElementById(${JSON.stringify(id)});
      if(!tab) return {success:false,error:'No encontré esa pestaña. Volvé a listar las pestañas.'};
      tab.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
      var cerrar=tab.querySelector('.tab-close-button-container button');
      if(!cerrar) return {success:false,error:'No encontré el botón de cerrar de esa pestaña.'};
      cerrar.click();
      return {success:true,id:${JSON.stringify(id)}};
    })()`);
  }

