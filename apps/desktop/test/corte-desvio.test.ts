import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ResultadoTest } from '../electron/main/trader/bots-mt5.js';
import {
  CONFIG_CORTE_POR_DEFECTO,
  CorteDesvio,
  colaBinomial,
  desdeElCorte,
  juzgarDesvio,
  leerConfigCorte,
  perdidaMediaBacktest,
  probRacha,
  type CorteRegistrado,
} from '../electron/main/trader/corte-desvio.js';
import type { ResultadoBot } from '../electron/main/trader/mt5-local.js';

// Backtest: 100 operaciones, 50 % de acierto, gana 2 por cada 1 que pierde
// (bruta ganada 1000, perdida 500: pérdida media 10), caída 60.
const TEST: ResultadoTest = {
  simbolo: 'US30.cash', temporalidad: 'M5', desde: '2026-01-01', hasta: '2026-12-01', modelo: 'ticks', moneda: 'USD',
  deposito: 10_000, gananciaNeta: 500, factorBeneficio: 2, drawdown: 60, drawdownPct: 0.6,
  operaciones: 100, ganadoras: 50, perdedoras: 50, probadoEn: '2026-12-02',
};
const C = CONFIG_CORTE_POR_DEFECTO;

/** Netos alternando ganar 20 y perder 10, como el backtest. */
function sano(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 20 : -10));
}

function vivoDe(netos: number[]) {
  let acumulado = 0;
  let pico = 0;
  let caida = 0;
  for (const x of netos) {
    acumulado += x;
    pico = Math.max(pico, acumulado);
    caida = Math.max(caida, pico - acumulado);
  }
  return { operaciones: netos.length, ganadoras: netos.filter((x) => x > 0).length, neta: acumulado, drawdown: caida, netos };
}

describe('números del corte', () => {
  it('cola binomial y racha', () => {
    expect(colaBinomial(0, 3, 0.5)).toBeCloseTo(0.125);
    expect(colaBinomial(3, 3, 0.5)).toBeCloseTo(1);
    // dos o más caras seguidas en 3 tiradas: HH?, ?HH -> 3/8
    expect(probRacha(2, 3, 0.5)).toBeCloseTo(3 / 8);
    expect(probRacha(4, 3, 0.5)).toBe(0);
    expect(perdidaMediaBacktest(TEST)).toBeCloseTo(10);
    expect(perdidaMediaBacktest({ ...TEST, factorBeneficio: null })).toBeNull();
  });
});

describe('juzgarDesvio', () => {
  it('rindiendo como el backtest no corta', () => {
    const j = juzgarDesvio(TEST, vivoDe(sano(40)), C);
    expect(j.cortar).toBe(false);
    expect(j.motivos).toEqual([]);
  });

  it('con pocas operaciones no juzga acierto ni racha', () => {
    const j = juzgarDesvio(TEST, vivoDe([-10, -10, -10, -10, -10]), C);
    expect(j.cortar).toBe(false);
    expect(j.pendientes.join(' ')).toMatch(/faltan 10 operaciones/);
  });

  it('corta por acierto bajo', () => {
    const netos = Array.from({ length: 30 }, (_, i) => (i % 6 === 0 ? 20 : -10)); // 5 de 30
    const j = juzgarDesvio(TEST, vivoDe(netos), { ...C, multiploDrawdown: 100 });
    expect(j.cortar).toBe(true);
    expect(j.motivos.join(' ')).toMatch(/acierto 5\/30/);
  });

  it('corta por racha de pérdidas', () => {
    const netos = [...sano(10), ...Array(11).fill(-10), ...sano(10)];
    const j = juzgarDesvio(TEST, vivoDe(netos), { ...C, multiploDrawdown: 100, pAcierto: 0 });
    expect(j.motivos.join(' ')).toMatch(/12 pérdidas seguidas/);
  });

  it('corta por pérdida media', () => {
    const netos = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 40 : -25));
    const j = juzgarDesvio(TEST, vivoDe(netos), C);
    expect(j.motivos.join(' ')).toMatch(/pérdida media de 25/);
  });

  it('el drawdown no espera el mínimo de operaciones', () => {
    const j = juzgarDesvio(TEST, { operaciones: 3, ganadoras: 0, neta: -100, drawdown: 100, netos: [-30, -30, -40] }, C);
    expect(j.cortar).toBe(true);
    expect(j.motivos.join(' ')).toMatch(/caída de 100/);
  });

  it('sin detalle del puente juzga lo que puede y dice qué no', () => {
    const j = juzgarDesvio(TEST, { ...vivoDe(sano(20)), netos: null }, C);
    expect(j.cortar).toBe(false);
    expect(j.pendientes.join(' ')).toMatch(/recompilar el puente/);
  });
});

describe('desdeElCorte', () => {
  const crudo: ResultadoBot = {
    neta: 10, operaciones: 4, ganadoras: 2, drawdown: 20, abiertas: 0, flotante: 0,
    detalle: [[11, 20], [12, -10], [13, -10], [14, 0]],
  };
  const corte = { base: { operaciones: 2, ganadoras: 1, neta: 10, ultimaPosicion: 12 } } as CorteRegistrado;

  it('después de un corte cuenta sólo lo nuevo', () => {
    const v = desdeElCorte(crudo, corte);
    expect(v.netos).toEqual([-10, 0]);
    expect(v.operaciones).toBe(2);
    expect(v.drawdown).toBe(10);
  });

  it('sin detalle resta los agregados y no inventa drawdown', () => {
    const { detalle: _d, ...sinDetalle } = crudo;
    const v = desdeElCorte(sinDetalle, corte);
    expect(v).toMatchObject({ operaciones: 2, ganadoras: 1, neta: 0, drawdown: null, netos: null });
  });
});

describe('leerConfigCorte', () => {
  it('archivo y variables de entorno', async () => {
    const archivo = join(await mkdtemp(join(tmpdir(), 'corte-')), 'c.json');
    await writeFile(archivo, JSON.stringify({ minOperaciones: 25, cuentasReales: true, pAcierto: 'x' }));
    const c = leerConfigCorte({}, archivo);
    expect(c.minOperaciones).toBe(25);
    expect(c.cuentasReales).toBe(true);
    expect(c.pAcierto).toBe(C.pAcierto);
    expect(leerConfigCorte({ QH_CORTE_DESVIO_REALES: '0' }, archivo).cuentasReales).toBe(false);
    expect(leerConfigCorte({ QH_CORTE_DESVIO: '0' }).activo).toBe(false);
    expect(leerConfigCorte({}).cuentasReales).toBe(false);
  });
});

describe('CorteDesvio', () => {
  async function armar(opciones: { demo: boolean; netos: number[]; reales?: boolean; detenerFalla?: boolean }) {
    const archivoRegistro = join(await mkdtemp(join(tmpdir(), 'corte-')), 'corte-desvio.jsonl');
    const v = vivoDe(opciones.netos);
    const bots = {
      estado: vi.fn(async () => ({
        bots: [
          { nombre: 'Bollinger', magico: 7, operando: true, cuenta: '77', demo: opciones.demo, ultimoTest: TEST },
          { nombre: 'SinPrueba', magico: 8, operando: true, cuenta: '77', demo: opciones.demo },
          { nombre: 'Quieto', magico: 9, operando: false, cuenta: '77', demo: opciones.demo, ultimoTest: TEST },
        ],
      })),
      detener: vi.fn(async () => {
        if (opciones.detenerFalla) throw new Error('no contestó');
        return { ok: true };
      }),
      enCurso: vi.fn(() => null),
    };
    const detalle = opciones.netos.map((x, i) => [100 + i, x] as [number, number]);
    const puente = {
      disponible: vi.fn(async () => true),
      resultados: vi.fn(async () => ({
        cuenta: '77',
        resultados: { 7: { neta: v.neta, operaciones: v.operaciones, ganadoras: v.ganadoras, drawdown: v.drawdown, abiertas: 0, flotante: 0, detalle } },
      })),
    };
    const avisar = vi.fn();
    const corte = new CorteDesvio({
      bots, puente, archivoRegistro, avisar,
      config: { ...C, cuentasReales: opciones.reales ?? false },
    });
    return { corte, bots, puente, avisar, archivoRegistro };
  }

  const MALO = Array.from({ length: 30 }, (_, i) => (i % 6 === 0 ? 20 : -10));

  it('pausa el bot en demo, lo anota y avisa; no toca los que no corresponde', async () => {
    const { corte, bots, puente, avisar, archivoRegistro } = await armar({ demo: true, netos: MALO });
    const r = await corte.revisar();
    expect(puente.resultados).toHaveBeenCalledWith([7], true);
    expect(bots.detener).toHaveBeenCalledTimes(1);
    expect(bots.detener).toHaveBeenCalledWith({ nombre: 'Bollinger' });
    expect(r.cortados[0]?.pausado).toBe(true);
    expect(avisar.mock.calls[0]?.[0]).toMatch(/Bollinger pausado/);
    const anotado = JSON.parse((await readFile(archivoRegistro, 'utf8')).trim()) as CorteRegistrado;
    expect(anotado.motivos.join(' ')).toMatch(/acierto/);
    expect(anotado.base.ultimaPosicion).toBe(129);
  });

  it('rindiendo bien no pausa', async () => {
    const { corte, bots } = await armar({ demo: true, netos: sano(40) });
    await corte.revisar();
    expect(bots.detener).not.toHaveBeenCalled();
  });

  it('en cuenta real no hace nada si no se prendió', async () => {
    const { corte, bots, puente } = await armar({ demo: false, netos: MALO });
    await corte.revisar();
    expect(puente.resultados).not.toHaveBeenCalled();
    expect(bots.detener).not.toHaveBeenCalled();
  });

  it('en cuenta real actúa sólo con cuentasReales prendido', async () => {
    const { corte, bots } = await armar({ demo: false, netos: MALO, reales: true });
    await corte.revisar();
    expect(bots.detener).toHaveBeenCalledWith({ nombre: 'Bollinger' });
  });

  it('si el bot no se detiene, avisa que hay que sacarlo a mano', async () => {
    const { corte, avisar } = await armar({ demo: true, netos: MALO, detenerFalla: true });
    const r = await corte.revisar();
    expect(r.cortados[0]?.pausado).toBe(false);
    expect(avisar.mock.calls[0]?.[1]).toMatch(/Sacalo a mano/);
  });

  it('vuelto a poner después de un corte, juzga sólo lo nuevo', async () => {
    const { corte, bots } = await armar({ demo: true, netos: MALO });
    await corte.revisar();
    bots.detener.mockClear();
    // Mismo historial, nada nuevo desde el corte: no vuelve a pausar.
    await corte.revisar();
    expect(bots.detener).not.toHaveBeenCalled();
  });

  it('con una prueba en curso no le pregunta nada a MT5', async () => {
    const { corte, bots, puente } = await armar({ demo: true, netos: MALO });
    bots.enCurso.mockReturnValue('probando X' as never);
    expect((await corte.revisar()).estado).toBe('ocupado');
    expect(puente.disponible).not.toHaveBeenCalled();
  });

  it('nunca manda órdenes: las dependencias no tienen cómo', async () => {
    const { puente, bots } = await armar({ demo: true, netos: MALO });
    expect(Object.keys(puente).sort()).toEqual(['disponible', 'resultados']);
    expect(Object.keys(bots).sort()).toEqual(['detener', 'enCurso', 'estado']);
  });
});
