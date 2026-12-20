import { describe, expect, it } from 'vitest';
import { confirmarVisible, type VentanaCartel } from '../electron/main/trader/cartel.js';

function ventana(estado: Partial<{ visible: boolean; minimizada: boolean; encima: boolean; destruida: boolean }> = {}) {
  const hechos: string[] = [];
  const v = {
    hechos,
    encima: estado.encima ?? false,
    isDestroyed: () => estado.destruida ?? false,
    isVisible: () => estado.visible ?? true,
    isMinimized: () => estado.minimizada ?? false,
    isAlwaysOnTop: () => v.encima,
    restore: () => hechos.push('restore'),
    show: () => hechos.push('show'),
    focus: () => hechos.push('focus'),
    moveTop: () => hechos.push('moveTop'),
    flashFrame: (t: boolean) => hechos.push(`flash:${t}`),
    setAlwaysOnTop: (e: boolean) => { v.encima = e; hechos.push(`encima:${e}`); },
  };
  return v;
}

const PEDIDO = { titulo: 'Probar bot', mensaje: 'Para probar X hay que cerrar MT5', detalle: 'd', aceptar: 'Probar' };

describe('cartel visible', () => {
  it('trae la ventana al frente, avisa, ata el cartel y deja todo como estaba', async () => {
    const v = ventana({ minimizada: true });
    const avisos: string[] = [];
    let padre: VentanaCartel | null = null;
    const acepta = await confirmarVisible({
      ventanas: () => [v],
      mostrar: async (p, o) => { padre = p; expect(o.buttons).toEqual(['Cancelar', 'Probar']); return { response: 1 }; },
      avisar: (t, c) => avisos.push(`${t}: ${c}`),
    }, PEDIDO);
    expect(acepta).toBe(true);
    expect(padre).toBe(v);
    expect(v.hechos).toEqual(['restore', 'show', 'encima:true', 'moveTop', 'focus', 'flash:true', 'flash:false', 'encima:false']);
    expect(avisos[0]).toMatch(/cartel esperando/);
  });

  it('una ventana que ya estaba encima de todo sigue encima, y cancelar es no', async () => {
    const v = ventana({ encima: true });
    expect(await confirmarVisible({ ventanas: () => [v], mostrar: async () => ({ response: 0 }) }, PEDIDO)).toBe(false);
    expect(v.encima).toBe(true);
  });

  it('prefiere una ventana visible y sale igual sin ventanas ni aviso', async () => {
    const oculta = ventana({ visible: false });
    const visible = ventana();
    let padre: unknown;
    await confirmarVisible({ ventanas: () => [oculta, visible], mostrar: async (p) => { padre = p; return { response: 1 }; } }, PEDIDO);
    expect(padre).toBe(visible);
    await expect(confirmarVisible({
      ventanas: () => [null, ventana({ destruida: true })],
      mostrar: async (p) => { expect(p).toBeNull(); return { response: 1 }; },
      avisar: () => { throw new Error('sin avisos'); },
    }, PEDIDO)).resolves.toBe(true);
  });
});
