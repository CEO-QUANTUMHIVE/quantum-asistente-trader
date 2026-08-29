import { ClienteCdp } from '../cdp/cliente.js';
import { esEtiquetaSensible, indiceDeControl } from '../../herramientas-definicion.js';

const ROLES_INTERACTIVOS = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'slider', 'spinbutton']);
const MAXIMO_CONTROLES = 80;
const MAXIMO_CANDIDATOS = 200;
const LOTE_CONCURRENTE = 10;
const MUNDO_AISLADO_NOMBRE = 'quantum-tradingview-aislado';
const PATRON_SENSIBLE = '\\b(comprar|pagar|purchase|buy|checkout|place order|borrar|eliminar|delete|remove|publicar|publish|enviar|send|submit|confirmar|confirm|autorizar|authorize)\\b';

export interface ControlPantalla { id: string; tipo: string; etiqueta: string; sensible: boolean; }
export interface ControlInternoTv { tipo: string; etiqueta: string; sensible: boolean; backendNodeId: number; }
export interface NodoAX { nodeId: string; ignored: boolean; role?: { value?: string }; name?: { value?: string }; backendDOMNodeId?: number; properties?: Array<{ name: string; value?: { value?: unknown } }>; }
export interface DetalleElementoTv { tipo: string; etiqueta: string; sensible: boolean; }

function esFocuseable(nodo: NodoAX): boolean { return nodo.properties?.some((p) => p.name === 'focusable' && p.value?.value === true) === true; }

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

export async function mundoAislado(cliente: ClienteCdp): Promise<number> {
  const { frameTree } = await cliente.enviar('Page.getFrameTree', {}) as { frameTree: { frame: { id: string } } };
  const { executionContextId } = await cliente.enviar('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: MUNDO_AISLADO_NOMBRE,
  }) as { executionContextId: number };
  return executionContextId;
}

export async function resolverEnMundoAislado(cliente: ClienteCdp, backendNodeId: number, mundo: number): Promise<{ objectId: string } | null> {
  try {
    const { object } = await cliente.enviar('DOM.resolveNode', {
      backendNodeId,
      executionContextId: mundo,
    }) as { object: { objectId: string } };
    return object;
  } catch {
    return null;
  }
}

export async function detalleDe(cliente: ClienteCdp, objectId: string): Promise<DetalleElementoTv | null> {
  try {
    const { result } = await cliente.enviar('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: FUNCION_DETALLE,
      returnByValue: true,
    }) as { result: { value: DetalleElementoTv } };
    return result.value;
  } catch {
    return null;
  }
}

export async function candidatosAX(cliente: ClienteCdp): Promise<NodoAX[]> {
  const { nodes } = await cliente.enviar('Accessibility.getFullAXTree', {}) as { nodes: NodoAX[] };
  const candidatos = nodes.filter((nodo) => {
    if (nodo.ignored || nodo.backendDOMNodeId === undefined) return false;
    const rol = nodo.role?.value ?? '';
    if (ROLES_INTERACTIVOS.has(rol)) return true;
    return rol !== 'generic' && rol !== '' && esFocuseable(nodo);
  });
  return candidatos.slice(0, MAXIMO_CANDIDATOS);
}

export async function armarControl(cliente: ClienteCdp, nodo: NodoAX, mundo: number): Promise<ControlInternoTv | null> {
  const backendNodeId = nodo.backendDOMNodeId as number;
  try {
    await cliente.enviar('DOM.getBoxModel', { backendNodeId });
  } catch {
    return null;
  }
  const objeto = await resolverEnMundoAislado(cliente, backendNodeId, mundo);
  if (objeto === null) return null;
  const detalle = await detalleDe(cliente, objeto.objectId);
  if (detalle === null) return null;
  return { tipo: detalle.tipo, etiqueta: detalle.etiqueta || nodo.name?.value || '', sensible: detalle.sensible, backendNodeId };
}

export async function buscarControlPorTexto(cliente: ClienteCdp, respaldo: string, mundo: number): Promise<number | null> {
  if (!respaldo) return null;
  const candidatos = await candidatosAX(cliente);
  const limpiar = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
  const exacto = candidatos.find((n) => limpiar(n.name?.value) === respaldo);
  const parcial = exacto ?? candidatos.find((n) => limpiar(n.name?.value).includes(respaldo));
  if (parcial?.backendDOMNodeId === undefined) return null;
  const objeto = await resolverEnMundoAislado(cliente, parcial.backendDOMNodeId, mundo);
  return objeto === null ? null : parcial.backendDOMNodeId;
}

export async function buscarEnPantalla(cliente: ClienteCdp): Promise<{ controles: ControlPantalla[], backendNodeIds: number[] }> {
  await cliente.enviar('DOM.enable', {});
  await cliente.enviar('Accessibility.enable', {});
  const mundo = await mundoAislado(cliente);
  const candidatos = await candidatosAX(cliente);

  const encontrados: ControlInternoTv[] = [];
  for (let inicio = 0; inicio < candidatos.length && encontrados.length < MAXIMO_CONTROLES; inicio += LOTE_CONCURRENTE) {
    const lote = candidatos.slice(inicio, inicio + LOTE_CONCURRENTE);
    const resueltos = await Promise.all(lote.map((nodo) => armarControl(cliente, nodo, mundo)));
    for (const control of resueltos) {
      if (control !== null) encontrados.push(control);
      if (encontrados.length >= MAXIMO_CONTROLES) break;
    }
  }

  return {
    backendNodeIds: encontrados.map((c) => c.backendNodeId),
    controles: encontrados.map((c, indice) => ({
      id: `qh-${indice + 1}`,
      tipo: c.tipo,
      etiqueta: c.etiqueta,
      sensible: c.sensible,
    })),
  };
}

export async function clickearEnPantalla(cliente: ClienteCdp, controlesPantalla: number[], control: unknown, confirmado: boolean, textoRespaldo?: string): Promise<string> {
  const indice = indiceDeControl(control);
  const respaldo = (textoRespaldo ?? '').trim().slice(0, 180);
  const mundo = await mundoAislado(cliente);

  let backendNodeId = controlesPantalla[indice];
  let porRespaldo = false;
  let objeto = backendNodeId === undefined ? null : await resolverEnMundoAislado(cliente, backendNodeId, mundo);

  if (objeto === null) {
    const encontrado = await buscarControlPorTexto(cliente, respaldo, mundo);
    if (encontrado === null) {
      throw new Error('el control cambió y no encontré nada parecido; buscá en pantalla de nuevo');
    }
    backendNodeId = encontrado;
    porRespaldo = true;
    objeto = await resolverEnMundoAislado(cliente, backendNodeId, mundo);
    if (objeto === null) throw new Error('el control cambió; buscá en pantalla de nuevo');
  }

  const detalle = await detalleDe(cliente, objeto.objectId);
  if (detalle === null) throw new Error('el control cambió; buscá en pantalla de nuevo');
  if ((detalle.sensible || esEtiquetaSensible(detalle.etiqueta)) && !confirmado) {
    throw new Error(`CONFIRMACION_REQUERIDA: ${detalle.etiqueta || String(control)}`);
  }

  const resultado = await cliente.enviar('Runtime.callFunctionOn', {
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
