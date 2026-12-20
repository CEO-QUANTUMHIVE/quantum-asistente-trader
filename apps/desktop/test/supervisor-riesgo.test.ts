import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  exposicion, fotoDesdePuente, LibroExposicion, leerConfigSupervisor, riesgoDePosicion, SupervisorRiesgo, violaciones,
  type ConfigSupervisor, type FotoCuenta,
} from '../electron/main/trader/supervisor-riesgo.js';

const AHORA = 1_000_000;
const foto = (cuenta: string, balance: number, posiciones: FotoCuenta['posiciones'], hora = AHORA): FotoCuenta =>
  ({ cuenta, demo: true, moneda: 'USD', balance, equity: balance, hora, posiciones });
const config = (extra: Partial<ConfigSupervisor> = {}): ConfigSupervisor =>
  ({ alPasarse: 'avisar', frescuraMs: 120_000, carpeta: '', ...extra });

describe('supervisor de exposición entre cuentas', () => {
  it('riesgo hasta el stop; un stop en ganancia no arriesga', () => {
    expect(riesgoDePosicion({ lado: 'compra', precioApertura: 100, sl: 99, volumen: 2, punto: 0.01, valorPunto: 0.1 })).toBeCloseTo(20);
    expect(riesgoDePosicion({ lado: 'venta', precioApertura: 100, sl: 99, volumen: 2, punto: 0.01, valorPunto: 0.1 })).toBe(0);
    expect(riesgoDePosicion({ lado: 'compra', precioApertura: 100, sl: 0, volumen: 1, punto: 0.01, valorPunto: 1 })).toBeNull();
  });

  it('suma dos cuentas y junta US30 con US30.cash; las fotos viejas no cuentan', () => {
    const { porMoneda, viejas } = exposicion([
      foto('1', 10_000, [{ ticket: 1, simbolo: 'US30', volumen: 1, riesgo: 100 }]),
      foto('2', 10_000, [{ ticket: 2, simbolo: 'US30.cash', volumen: 1, riesgo: 150 }, { ticket: 3, simbolo: 'XAUUSD', volumen: 1, riesgo: null }]),
      foto('3', 50_000, [{ ticket: 4, simbolo: 'US30', volumen: 1, riesgo: 999 }], AHORA - 300_000),
    ], AHORA, 120_000);
    expect(viejas).toEqual(['3']);
    const e = porMoneda[0]!;
    expect(e.capital).toBe(20_000);
    expect(e.riesgo).toBe(250);
    expect(e.porActivo).toEqual([{ activo: 'US30', riesgo: 250, riesgoPct: 1.25 }]);
    expect(e.sinStop).toEqual([{ cuenta: '2', ticket: 3, simbolo: 'XAUUSD' }]);
  });

  it('una orden que pasa el tope total o por activo no sale', () => {
    const { porMoneda } = exposicion([foto('1', 10_000, [{ ticket: 1, simbolo: 'US30', volumen: 1, riesgo: 150 }])], AHORA, 120_000);
    expect(violaciones(porMoneda, config())).toEqual([]);
    expect(violaciones(porMoneda, config({ riesgoTotalMaxPct: 2 }), { simbolo: 'XAUUSD', moneda: 'USD', riesgo: 40 })).toEqual([]);
    expect(violaciones(porMoneda, config({ riesgoTotalMaxPct: 2 }), { simbolo: 'XAUUSD', moneda: 'USD', riesgo: 60 })[0]).toMatch(/riesgo total 2.10%/);
    expect(violaciones(porMoneda, config({ riesgoPorActivoMaxPct: 1.5 }), { simbolo: 'US30.cash', moneda: 'USD', riesgo: 10 })[0]).toMatch(/US30 1.60%/);
    expect(violaciones(porMoneda, config({ posicionesMax: 1 }), { simbolo: 'X', moneda: 'USD', riesgo: 1 })[0]).toMatch(/2 posiciones/);
    expect(violaciones(porMoneda, config({ riesgoTotalMaxPct: 5 }), { simbolo: 'X', moneda: 'USD', riesgo: null })[0]).toMatch(/no puedo medir/);
  });

  it('el libro guarda una foto por cuenta y el supervisor avisa una vez y frena si se configuró', async () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'expo-'));
    const libro = new LibroExposicion(carpeta);
    await libro.escribir(foto('otra', 10_000, [{ ticket: 9, simbolo: 'US30', volumen: 1, riesgo: 300 }], Date.now()));
    const avisar = vi.fn();
    const detenerBots = vi.fn(async () => {});
    const s = new SupervisorRiesgo({
      config: config({ riesgoTotalMaxPct: 1, alPasarse: 'frenar_bots', carpeta }),
      libro,
      foto: async () => foto('esta', 10_000, [{ ticket: 1, simbolo: 'US30.cash', volumen: 1, riesgo: 100 }], Date.now()),
      avisar,
      detenerBots,
    });
    const estado = await s.revisar();
    expect(estado.porMoneda[0]!.cuentas.sort()).toEqual(['esta', 'otra']);
    expect(estado.violaciones[0]).toMatch(/riesgo total 2.00%/);
    expect(detenerBots).toHaveBeenCalledTimes(1);
    await s.revisar();
    expect(avisar).toHaveBeenCalledTimes(1);
    expect((await s.violacionesParaEA()).length).toBeGreaterThan(0);
  });

  it('sin topes no hace nada', async () => {
    const s = new SupervisorRiesgo({ config: config(), libro: { escribir: vi.fn(), leer: vi.fn(async () => []) }, foto: vi.fn() });
    expect(s.activo).toBe(false);
    expect(await s.violacionesParaOrden({ simbolo: 'US30', moneda: 'USD', riesgo: 1e9 })).toEqual([]);
  });

  it('config por variables o archivo', () => {
    const c = leerConfigSupervisor({ QH_SUPERVISOR_RIESGO_TOTAL_PCT: '3', QH_SUPERVISOR_AL_PASARSE: 'frenar_bots' }, '/no/existe.json', '/tmp/x');
    expect(c).toMatchObject({ riesgoTotalMaxPct: 3, alPasarse: 'frenar_bots', carpeta: '/tmp/x', frescuraMs: 120_000 });
  });

  it('la foto se arma con el puente y mide el riesgo de cada posición', async () => {
    const puente = {
      disponible: async () => true,
      riesgo: async () => ({ cuenta: '7', demo: true, moneda: 'USD', balance: 5000, equity: 5000,
        posiciones: [{ ticket: 1, simbolo: 'US30.cash', volumen: 0.5, sl: 47_900, precioApertura: 48_000, lado: 'compra' as const }] }),
      simbolo: async () => ({ punto: 0.01, valorPunto: 0.01 }),
    };
    const f = (await fotoDesdePuente(puente)())!;
    expect(f.posiciones[0]!.riesgo).toBeCloseTo(50);
  });
});
