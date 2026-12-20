import { mkdtemp, readFile, writeFile, mkdir, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_POR_DEFECTO,
  FiltroNoticias,
  estadoDeSimbolo,
  leerCalendarioMt5,
  leerCalendarioWeb,
  monedasDeSimbolo,
  normalizarConfig,
  textoConfigEa,
  type Noticia,
} from '../electron/main/trader/filtro-noticias.js';

const AHORA = Date.parse('2026-12-18T13:20:00Z');
const NFP: Noticia = { momento: Date.parse('2026-12-18T13:30:00Z'), moneda: 'USD', titulo: 'Non-Farm Employment Change', importancia: 'alta', fuente: 'web' };
const PRENDIDO = normalizarConfig({ activo: true });

async function carpeta() {
  const dir = await mkdtemp(join(tmpdir(), 'noticias-'));
  return { dir, rutaConfig: join(dir, 'app', 'filtro-noticias.json'), rutaConfigEa: join(dir, 'Common', 'Files', 'QuantumTrader', 'noticias.cfg') };
}

function web(json: unknown, ok = true): typeof fetch {
  return (async () => ({ ok, status: ok ? 200 : 503, json: async () => json })) as unknown as typeof fetch;
}

const FF = [
  { title: 'Non-Farm Employment Change', country: 'USD', date: '2026-12-18T08:30:00-05:00', impact: 'High' },
  { title: 'German Ifo', country: 'EUR', date: '2026-12-18T09:00:00+00:00', impact: 'High' },
  { title: 'Bank Holiday', country: 'JPY', date: '2026-12-18T00:00:00+00:00', impact: 'Holiday' },
  { title: 'Crude Oil Inventories', country: 'USD', date: '2026-12-18T15:30:00+00:00', impact: 'Medium' },
];

describe('reglas del filtro de noticias', () => {
  it('viene apagado y sin cerrar posiciones', () => {
    const c = normalizarConfig({});
    expect(c.activo).toBe(false);
    expect(c.cerrarAbiertas).toBe(false);
    expect(c.minutosAntes).toBe(15);
  });

  it('US30 con sufijo del bróker depende del USD; los pares se parten', () => {
    expect(monedasDeSimbolo('US30.cash', CONFIG_POR_DEFECTO)).toEqual(['USD']);
    expect(monedasDeSimbolo('XAUUSD', CONFIG_POR_DEFECTO)).toEqual(['XAU', 'USD']);
    expect(monedasDeSimbolo('ALGO', CONFIG_POR_DEFECTO)).toEqual([]);
  });

  it('pausa US30 dentro de la ventana y no fuera', () => {
    const dentro = estadoDeSimbolo('US30.cash', [NFP], PRENDIDO, AHORA);
    expect(dentro.pausa).toBe(true);
    expect(dentro.motivo).toContain('Non-Farm');
    expect(dentro.hasta).toBe(NFP.momento + 15 * 60_000);
    expect(estadoDeSimbolo('US30', [NFP], PRENDIDO, NFP.momento - 16 * 60_000).pausa).toBe(false);
    expect(estadoDeSimbolo('US30', [NFP], PRENDIDO, NFP.momento + 16 * 60_000).pausa).toBe(false);
  });

  it('no pausa con el filtro apagado ni por otra moneda', () => {
    expect(estadoDeSimbolo('US30', [NFP], CONFIG_POR_DEFECTO, AHORA).pausa).toBe(false);
    expect(estadoDeSimbolo('DE40', [NFP], PRENDIDO, AHORA).pausa).toBe(false);
  });

  it('los sintéticos de Deriv nunca se pausan, aunque su moneda sea USD', () => {
    const e = estadoDeSimbolo('Volatility 75 Index', [NFP], PRENDIDO, AHORA);
    expect(e.pausa).toBe(false);
    expect(e.motivo).toContain('sintético');
  });

  it('importancia media solo cuenta si se pide', () => {
    const media = { ...NFP, importancia: 'media' as const };
    expect(estadoDeSimbolo('US30', [media], PRENDIDO, AHORA).pausa).toBe(false);
    expect(estadoDeSimbolo('US30', [media], normalizarConfig({ activo: true, importancia: 'media' }), AHORA).pausa).toBe(true);
  });

  it('rechaza ventanas absurdas', () => {
    expect(() => normalizarConfig({ minutosAntes: -5 })).toThrow(/minutos_antes/);
    expect(() => normalizarConfig({ minutosDespues: 9999 })).toThrow(/minutos_despues/);
  });

  it('el archivo para el EA lleva lo que lee NoticiaEnCurso', () => {
    const texto = textoConfigEa(normalizarConfig({ activo: true, cerrarAbiertas: true, minutosAntes: 30 }));
    expect(texto).toContain('activo=1');
    expect(texto).toContain('antes=30');
    expect(texto).toContain('cerrar=1');
    expect(texto).toContain('importancia=3');
    expect(texto).toContain('monedas.US30=USD');
  });
});

describe('fuentes del calendario', () => {
  it('lee el calendario web en UTC y saltea feriados', () => {
    const n = leerCalendarioWeb(FF);
    expect(n).toHaveLength(3);
    expect(n[0]).toMatchObject({ moneda: 'USD', importancia: 'alta', momento: NFP.momento });
  });

  it('une eventos y valores de MT5 y corrige la hora del servidor', () => {
    const eventos = { events: [{ id: 840030016, name: 'Nonfarm Payrolls', importance: 'CALENDAR_IMPORTANCE_HIGH' }] };
    // 15:30 hora del servidor (UTC+2) = 13:30 UTC.
    const valores = [{ event_id: 840030016, time: '2026.12.18 15:30' }];
    const n = leerCalendarioMt5(eventos, valores, 'USD', 2 * 3600_000);
    expect(n).toEqual([{ momento: NFP.momento, moneda: 'USD', titulo: 'Nonfarm Payrolls', importancia: 'alta', fuente: 'mt5' }]);
  });
});

describe('FiltroNoticias', () => {
  it('usa MT5 primero y la web si MT5 falla, con aviso', async () => {
    const rutas = await carpeta();
    const mt5 = { disponible: async () => false, llamar: async () => ({}) };
    const filtro = new FiltroNoticias({ ...rutas, mt5, fetchImpl: web(FF), ahora: () => AHORA });
    await filtro.configurar({ activo: true });
    const r = (await filtro.herramienta({ accion: 'proximas', simbolo: 'US30.cash', horas: 6 })) as { fuente: string; aviso?: string; noticias: unknown[] };
    expect(r.fuente).toBe('web');
    expect(r.aviso).toContain('MT5');
    expect(r.noticias).toHaveLength(1);
  });

  it('con MT5 andando no va a la web', async () => {
    const rutas = await carpeta();
    const mt5 = {
      disponible: async () => true,
      llamar: async (h: string) =>
        h === 'get_time_information'
          ? { utc_time: '2026-12-18T13:20:00Z', trade_server_last_known_time: '2026-12-18T15:20:00' }
          : h === 'economic_calendar_list_events_by_currency'
            ? [{ id: 1, name: 'Nonfarm Payrolls', importance: 3 }]
            : [{ event_id: 1, time: '2026-12-18 15:30:00' }],
    };
    const filtro = new FiltroNoticias({ ...rutas, mt5, fetchImpl: web([], false), ahora: () => AHORA });
    await filtro.configurar({ activo: true });
    const e = await filtro.estado('US30');
    expect(e.fuente).toBe('mt5');
    expect(e.pausa).toBe(true);
  });

  it('si no hay calendario lo dice con el motivo de cada fuente', async () => {
    const rutas = await carpeta();
    const filtro = new FiltroNoticias({ ...rutas, mt5: null, fetchImpl: web({}, false), ahora: () => AHORA });
    await expect(filtro.noticias()).rejects.toThrow(/MT5.*web/);
  });

  it('configurar guarda, deja el archivo del EA y fija monedas de un símbolo', async () => {
    const rutas = await carpeta();
    const filtro = new FiltroNoticias({ ...rutas, fetchImpl: web(FF), ahora: () => AHORA });
    await filtro.herramienta({ accion: 'configurar', activo: true, cerrar_abiertas: true, minutos_antes: 20, simbolo: 'AUS200', monedas: 'aud' });
    const cfg = await readFile(rutas.rutaConfigEa, 'utf8');
    expect(cfg).toContain('activo=1');
    expect(cfg).toContain('antes=20');
    expect(cfg).toContain('monedas.AUS200=AUD');
    const otra = new FiltroNoticias({ ...rutas, fetchImpl: web(FF), ahora: () => AHORA });
    expect((await otra.leerConfig()).cerrarAbiertas).toBe(true);
    await expect(filtro.herramienta({ accion: 'configurar', simbolo: 'Boom 1000 Index', monedas: 'USD' })).rejects.toThrow(/sintéticos/);
  });

  it('frena las órdenes del asistente en la ventana, salvo en sintéticos o si se apagó', async () => {
    const rutas = await carpeta();
    const filtro = new FiltroNoticias({ ...rutas, fetchImpl: web(FF), ahora: () => AHORA });
    expect(await filtro.bloqueoDeOrden('US30')).toBeNull();
    await filtro.configurar({ activo: true });
    expect(await filtro.bloqueoDeOrden('US30.cash')).toContain('Non-Farm');
    expect(await filtro.bloqueoDeOrden('Volatility 75 Index')).toBeNull();
    await filtro.configurar({ bloquearOrdenesDelAsistente: false });
    expect(await filtro.bloqueoDeOrden('US30')).toBeNull();
  });

  it('lee las pausas que anotan los propios bots y descarta las viejas', async () => {
    const rutas = await carpeta();
    const comun = join(rutas.dir, 'Common', 'Files', 'QuantumTrader');
    await mkdir(comun, { recursive: true });
    await writeFile(join(comun, 'BotUS30.noticias.txt'), 'pausa=si\nmotivo=noticia USD NFP\nsimbolo=US30.cash\ncerrar=no\n');
    await writeFile(join(comun, 'Viejo.noticias.txt'), 'pausa=si\nmotivo=x\nsimbolo=US30\ncerrar=no\n');
    const viejo = new Date(Date.now() - 10 * 60_000);
    await utimes(join(comun, 'Viejo.noticias.txt'), viejo, viejo);
    const filtro = new FiltroNoticias({ ...rutas, fetchImpl: web(FF) });
    const r = (await filtro.herramienta({ accion: 'estado' })) as { botsEnPausa: Array<{ bot: string }> };
    expect(r.botsEnPausa.map((b) => b.bot)).toEqual(['BotUS30']);
  });
});
