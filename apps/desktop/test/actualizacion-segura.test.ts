import { describe, expect, it, vi } from 'vitest';
import { ActualizacionSegura, actualizarSolo, decidir } from '../electron/main/actualizacion-segura.js';

const libre = async () => null;

describe('cuándo se puede instalar', () => {
  it('con posiciones abiertas, sin saber cuántas o con la app ocupada, no', async () => {
    expect(await decidir({ posicionesAbiertas: async () => 2, ocupada: libre })).toEqual({ instalar: false, motivo: 'hay 2 posiciones abiertas' });
    expect((await decidir({ posicionesAbiertas: async () => null, ocupada: libre })).instalar).toBe(false);
    expect((await decidir({ posicionesAbiertas: async () => { throw new Error('sin puente'); }, ocupada: libre })).instalar).toBe(false);
    expect(await decidir({ posicionesAbiertas: async () => 0, ocupada: async () => 'probando un bot' }))
      .toEqual({ instalar: false, motivo: 'probando un bot' });
  });

  it('sin posiciones y libre, sí', async () => {
    expect(await decidir({ posicionesAbiertas: async () => 0, ocupada: libre })).toEqual({ instalar: true });
  });
});

describe('espera el momento', () => {
  it('espera mientras haya posiciones y recién después instala', async () => {
    const posiciones = [1, 1, 0];
    const instalar = vi.fn();
    const registros: string[] = [];
    await new ActualizacionSegura({
      posicionesAbiertas: async () => posiciones.shift() ?? 0,
      ocupada: libre,
      instalar,
      registrar: (t) => registros.push(t),
      esperar: async () => {},
    }).cuandoSePueda('0.8.0');
    expect(instalar).toHaveBeenCalledOnce();
    // el mismo motivo se anota una vez, no en cada vuelta
    expect(registros).toEqual(['la 0.8.0 espera: hay 1 posiciones abiertas', 'instalo la 0.8.0: no hay posiciones abiertas']);
  });

  it('se apaga con QH_ACTUALIZAR_SOLO=0', () => {
    expect(actualizarSolo({})).toBe(true);
    expect(actualizarSolo({ QH_ACTUALIZAR_SOLO: '0' })).toBe(false);
  });
});
