import { describe, expect, it, vi } from 'vitest';
// herramientas.ts importa electron (app, shell): no hace falta el de verdad.
vi.mock('electron', () => ({ app: { getPath: () => '' }, shell: { openExternal: vi.fn() } }));

import { ejecutarHerramientas, MEMORIA_APAGADA } from '../electron/main/herramientas';

// Regla de producto: "con el boton de Aprender guarda en la memoria y sin el
// boton no guarda". El bloqueo esta en el codigo y no en el prompt: el modelo
// no puede saltearlo pidiendo la herramienta igual.
function servicios(aprendiendo?: boolean) {
  const trader = {
    recordar: vi.fn(async () => ({ ok: true })),
    guardarEstrategia: vi.fn(async () => ({ ok: true })),
    consultarMemoria: vi.fn(async () => []),
  };
  return {
    trader,
    servicios: {
      trader: trader as never,
      ...(aprendiendo === undefined ? {} : { aprendiendo: () => aprendiendo }),
    },
  };
}

async function una(nombre: string, s: ReturnType<typeof servicios>['servicios']) {
  const [r] = await ejecutarHerramientas(
    [{ id: '1', name: nombre, args: { categoria: 'perfil', contenido: 'Opera el Dow', nombre: 'x', indicadores: [] } }],
    {} as never,
    s,
  );
  return r!.response;
}

describe('memoria solo con el boton Aprender', () => {
  it.each(['trader_recordar', 'trader_guardar_estrategia'])('%s sin Aprender devuelve VALIDATION_ERROR y no guarda', async (nombre) => {
    const { trader, servicios: s } = servicios(false);
    const respuesta = await una(nombre, s);
    expect('error' in respuesta && respuesta.error).toMatchObject({ tipo: 'VALIDATION_ERROR', mensaje: MEMORIA_APAGADA });
    expect(trader.recordar).not.toHaveBeenCalled();
    expect(trader.guardarEstrategia).not.toHaveBeenCalled();
  });

  it('sin saber el estado del boton, se toma como apagado', async () => {
    const { trader, servicios: s } = servicios(undefined);
    const respuesta = await una('trader_recordar', s);
    expect('error' in respuesta).toBe(true);
    expect(trader.recordar).not.toHaveBeenCalled();
  });

  it('con Aprender prendido guarda', async () => {
    const { trader, servicios: s } = servicios(true);
    expect('output' in (await una('trader_recordar', s))).toBe(true);
    expect('output' in (await una('trader_guardar_estrategia', s))).toBe(true);
    expect(trader.recordar).toHaveBeenCalledOnce();
    expect(trader.guardarEstrategia).toHaveBeenCalledOnce();
  });

  it('consultar la memoria no depende del boton', async () => {
    const { trader, servicios: s } = servicios(false);
    expect('output' in (await una('trader_consultar_memoria', s))).toBe(true);
    expect(trader.consultarMemoria).toHaveBeenCalledOnce();
  });
});
