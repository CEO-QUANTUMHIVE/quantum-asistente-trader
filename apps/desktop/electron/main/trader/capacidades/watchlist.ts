interface NodoAX { nodeId: string; ignored: boolean; role?: { value?: string }; name?: { value?: string }; backendDOMNodeId?: number; properties?: Array<{ name: string; value?: { value?: unknown } }>; }
import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';

export async function leerWatchlist(cliente: ClienteCdp): Promise<unknown> {
    await cliente.enviar('DOM.enable', {});
    await cliente.enviar('Accessibility.enable', {});
    const { nodes } = await cliente.enviar('Accessibility.getFullAXTree', {}) as { nodes: NodoAX[] };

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

