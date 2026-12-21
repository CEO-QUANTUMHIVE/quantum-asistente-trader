import { describe, expect, it } from 'vitest';
import { cambiarVerYAprender, elegirPantalla, type PuertosVerYAprender } from '../src/orbe/ver-y-aprender.js';

/** Un solo botón "Ver y aprender" (Sergio, 21/12/2026): pantalla y modo enseñanza van juntos. */

function puertos(fallaEn?: string) {
  const pasos: string[] = [];
  const paso = (nombre: string) => async (a: boolean) => {
    pasos.push(`${nombre}:${a}`);
    if (fallaEn === `${nombre}:${a}`) throw new Error(`falló ${nombre}`);
  };
  const p: PuertosVerYAprender = {
    elegirFuente: async (id) => { pasos.push(`fuente:${id}`); },
    pantalla: paso('pantalla'),
    vision: paso('vision'),
    aprendizajeRemoto: paso('remoto'),
    aprendizajeLocal: async (a) => {
      pasos.push(`local:${a}`);
      return { aprendiendo: fallaEn === 'local-no' ? false : a };
    },
  };
  return { p, pasos };
}

const FUENTES = [{ source_id: 'window:1', name: 'MT5' }, { source_id: 'screen:0', name: 'Pantalla' }];

describe('Ver y aprender', () => {
  it('prender comparte la pantalla entera y prende el modo enseñanza', async () => {
    const { p, pasos } = puertos();
    await cambiarVerYAprender(true, FUENTES, p);
    expect(pasos).toEqual(['fuente:screen:0', 'pantalla:true', 'vision:true', 'remoto:true', 'local:true']);
  });

  it('apagar corta todo, aunque un paso falle', async () => {
    const { p, pasos } = puertos('remoto:false');
    await cambiarVerYAprender(false, FUENTES, p);
    expect(pasos).toEqual(['remoto:false', 'local:false', 'pantalla:false', 'vision:false']);
  });

  it('si algo falla al prender, no queda la pantalla compartida a medias', async () => {
    const { p, pasos } = puertos('remoto:true');
    await expect(cambiarVerYAprender(true, FUENTES, p)).rejects.toThrow('falló remoto');
    expect(pasos.slice(-2)).toEqual(['pantalla:false', 'vision:false']);
  });

  it('si el modo enseñanza no queda prendido, apaga todo', async () => {
    const { p, pasos } = puertos('local-no');
    await expect(cambiarVerYAprender(true, FUENTES, p)).rejects.toThrow(/Ver y aprender/);
    expect(pasos).toContain('pantalla:false');
  });

  it('sin pantallas no hace nada', async () => {
    const { p, pasos } = puertos();
    await expect(cambiarVerYAprender(true, [], p)).rejects.toThrow(/ninguna pantalla/);
    expect(pasos).toEqual([]);
    expect(elegirPantalla([{ source_id: 'window:1', name: 'x' }])?.source_id).toBe('window:1');
  });
});
