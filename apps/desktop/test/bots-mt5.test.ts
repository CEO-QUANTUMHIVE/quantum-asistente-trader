import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotsMt5, parametrosDe, parametrosDistintos, type Confirmacion, type TrabajoBot } from '../electron/main/trader/bots-mt5.js';

const CODIGO = [
  'input ENUM_TIMEFRAMES InpTemporalidad = PERIOD_H1;',
  'input double InpLote = 0.1;',
  'input int    InpStopPuntos = 200;',
  'input int    InpTakeProfitPuntos = 400;',
  'input bool   InpSoloDemo = true;   // solo demo',
  'input long   InpCuenta = 0;        // cuenta',
  'void OnTick() {}',
].join('\n');
const PEDIDO = {
  nombre: 'Cruce', codigo: CODIGO, simbolo: 'EURUSD', temporalidad: 'H1', lote: 0.1,
  stop_puntos: 200, tp_puntos: 400, estrategia: 'Cruce: EURUSD H1',
};
const utf16 = (ruta: string, texto: string) => writeFileSync(ruta, `\uFEFF${texto}`, 'utf16le');

let raiz: string;
let datos: string;
let experts: string;
let comun: string;
beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'bots-'));
  datos = join(raiz, 'Terminal', 'ABC');
  experts = join(datos, 'MQL5', 'Experts', 'QuantumTrader');
  comun = join(raiz, 'Terminal', 'Common', 'Files', 'QuantumTrader');
  mkdirSync(datos, { recursive: true });
  mkdirSync(comun, { recursive: true });
  utf16(join(datos, 'origin.txt'), join(raiz, 'MT5'));
});
afterEach(() => rmSync(raiz, { recursive: true, force: true }));

/** Un MetaTrader de mentira: escribe en disco lo mismo que el de verdad. */
function crear(opciones: {
  demo?: boolean;
  acepta?: boolean;
  compila?: boolean;
  cierra?: boolean;
  alLanzar?: (config: string) => void;
  verificarBot?: (bot: { simbolo: string; lote?: number; stopPuntos?: number }) => Promise<string[]>;
} = {}) {
  const carteles: Confirmacion[] = [];
  const pasos: string[] = [];
  const cuenta = { cuentas: ['77'], cuentaActiva: '77', servidor: 'Broker-Demo', demo: opciones.demo ?? true };
  const bots = new BotsMt5({
    puente: {
      disponible: async () => true,
      estado: async () => cuenta,
      simbolo: async (simbolo) => ({
        simbolo, punto: 0.00001, digitos: 5, loteMinimo: 0.01, loteMaximo: 50, lotePaso: 0.01,
        distanciaMinima: 0, spread: 5, valorPunto: 1,
      }),
      cerrar: () => { pasos.push('cerrar puente'); },
    },
    conectar: async () => { pasos.push('conectar'); return { conectado: true, detalle: '' }; },
    rutaTerminal: async () => join(raiz, 'MT5', 'terminal64.exe'),
    confirmar: async (c) => { carteles.push(c); return opciones.acepta ?? true; },
    ...(opciones.verificarBot ? { verificarBot: opciones.verificarBot } : {}),
    carpetaDatos: join(raiz, 'Terminal'),
    compilar: async (_m, fuente, log) => {
      if (opciones.compila === false) utf16(log, `${fuente}(12,5) : error 256: undeclared identifier 'x'\r\nResult: 1 errors`);
      else writeFileSync(fuente.replace('.mq5', '.ex5'), '');
    },
    cerrarTerminal: async () => { pasos.push('cerrar terminal'); return opciones.cierra ?? true; },
    lanzarTerminal: (_ruta, config) => {
      pasos.push('lanzar');
      opciones.alLanzar?.(readFileSync(config, 'utf16le'));
      return { termino: Promise.resolve(0) };
    },
    // El tope de 15 minutos del probador no puede ganar la carrera en el test.
    esperar: (ms) => (ms > 60_000 ? new Promise(() => {}) : Promise.resolve()),
  });
  return { bots, carteles, pasos, cuenta };
}

async function terminar(bots: BotsMt5): Promise<TrabajoBot> {
  let trabajo!: TrabajoBot;
  await vi.waitFor(async () => {
    trabajo = ((await bots.estado()) as { trabajo: TrabajoBot }).trabajo;
    expect(['listo', 'cancelado', 'error']).toContain(trabajo.fase);
  });
  return trabajo;
}

function escribirTest(lote = '0.1'): void {
  writeFileSync(join(comun, 'Cruce.test.txt'),
    'estado=ok\nsimbolo=EURUSD\nmoneda=USD\ndeposito=10000.00\nganancia_neta=-79.23\nfactor_beneficio=0.8749\n'
    + 'drawdown=207.71\ndrawdown_pct=2.07\noperaciones=44\nganadoras=14\nperdedoras=30\n');
  utf16(join(datos, 'QuantumTrader_Cruce.htm'),
    `<td>InpTemporalidad=16385</td><td>InpLote=${lote}</td><td>InpStopPuntos=200</td>`
    + '<td>InpTakeProfitPuntos=400</td><td>InpSoloDemo=true</td><td>InpCuenta=0</td>');
}

function latido(cambios: Record<string, string> = {}): void {
  const base = {
    estado: 'operando', motivo: '', cuenta: '77', demo: 'si', simbolo: 'EURUSD', lote: '0.1',
    stop_puntos: '200', tp_puntos: '400', habilitado: 'si', posicion: 'no', ...cambios,
  };
  writeFileSync(join(comun, 'Cruce.estado.txt'), Object.entries(base).map(([k, v]) => `${k}=${v}`).join('\n'));
}

describe('parámetros del bot', () => {
  it('los saca del código con el período en número', () => {
    expect(parametrosDe(CODIGO)).toEqual({
      InpTemporalidad: '16385', InpLote: '0.1', InpStopPuntos: '200', InpTakeProfitPuntos: '400',
      InpSoloDemo: 'true', InpCuenta: '0',
    });
  });

  it('avisa cuáles no son los del reporte', () => {
    expect(parametrosDistintos('<b>InpLote=0.10</b>', { InpLote: '0.1' })).toEqual([]);
    expect(parametrosDistintos('<b>InpLote=0.1</b>', { InpLote: '0.2', InpX: '1' })).toHaveLength(2);
  });
});

describe('instalar', () => {
  it('guarda el bot en el terminal en uso y dice cuánta plata es el stop', async () => {
    const { bots } = crear();
    await expect(bots.instalar(PEDIDO)).resolves.toMatchObject({
      ok: true, compilado: true, stop_en_precio: 0.002, perdida_por_stop: 20, ganancia_por_tp: 40,
    });
    expect(existsSync(join(experts, 'Cruce.mq5'))).toBe(true);
  });

  it('si no compila devuelve los errores y no queda como bot', async () => {
    const { bots } = crear({ compila: false });
    await expect(bots.instalar(PEDIDO)).resolves.toMatchObject({
      ok: false, errores: ["línea 12: error 256: undeclared identifier 'x'"],
    });
    expect(await bots.estado()).toMatchObject({ bots: [] });
  });

  it('rechaza un stop de menos de 3 spreads', async () => {
    const { bots } = crear();
    await expect(bots.instalar({ ...PEDIDO, stop_puntos: 14 })).rejects.toThrow(/3 veces el spread/);
    await expect(bots.instalar({ ...PEDIDO, stop_puntos: 15 })).resolves.toMatchObject({ ok: true });
  });

  it('rechaza un lote que el bróker no acepta y un nombre con ruta', async () => {
    const { bots } = crear();
    await expect(bots.instalar({ ...PEDIDO, lote: 0.001 })).rejects.toThrow(/0.01 a 50/);
    await expect(bots.instalar({ ...PEDIDO, nombre: '..\\fuera' })).rejects.toThrow(/inválido/);
  });

  it('no cambia un bot que está operando', async () => {
    const { bots } = crear();
    latido();
    await expect(bots.instalar(PEDIDO)).rejects.toThrow(/está operando/);
  });
});

describe('probar', () => {
  it('cierra MT5, corre el probador, lo vuelve a abrir y devuelve los números', async () => {
    let config = '';
    const { bots, pasos } = crear({ alLanzar: (c) => { config = c; escribirTest(); } });
    await bots.instalar(PEDIDO);
    await bots.probar({ nombre: 'Cruce', desde: '2026-09-01', hasta: '2026-12-01' });
    expect(await terminar(bots)).toMatchObject({
      fase: 'listo', resultado: { gananciaNeta: -79.23, factorBeneficio: 0.87, drawdownPct: 2.07, operaciones: 44 },
    });
    expect(pasos).toEqual(['cerrar puente', 'cerrar terminal', 'lanzar', 'conectar']);
    expect(config).toContain('FromDate=2026.09.01');
    expect(readFileSync(join(datos, 'MQL5', 'Profiles', 'Tester', 'Cruce.set'), 'utf16le')).toContain('InpLote=0.1');
  });

  it('no informa un resultado hecho con parámetros viejos', async () => {
    const { bots } = crear({ alLanzar: () => escribirTest('0.5') });
    await bots.instalar(PEDIDO);
    await bots.probar({ nombre: 'Cruce' });
    const trabajo = await terminar(bots);
    expect(trabajo.fase).toBe('error');
    expect(trabajo.motivo).toMatch(/InpLote: se esperaba 0.1 y corrió con 0.5/);
  });

  it('si MT5 no corrió la prueba da el motivo de su registro y lo vuelve a abrir', async () => {
    const { bots, pasos } = crear({
      alLanzar: () => {
        const d = new Date();
        const dia = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        mkdirSync(join(datos, 'logs'), { recursive: true });
        utf16(join(datos, 'logs', `${dia}.log`),
          'AA\t2\t00:00:00.000\tTester\tviejo\r\nDG\t2\t23:59:59.999\tTester\tsymbol EURUSD not exist\r\n');
      },
    });
    await bots.instalar(PEDIDO);
    await bots.probar({ nombre: 'Cruce' });
    expect((await terminar(bots)).motivo).toMatch(/prueba: symbol EURUSD not exist$/);
    expect(pasos.at(-1)).toBe('conectar');
  });

  it('sin la confirmación no toca MetaTrader', async () => {
    const { bots, pasos } = crear({ acepta: false });
    await bots.instalar(PEDIDO);
    await bots.probar({ nombre: 'Cruce' });
    expect((await terminar(bots)).fase).toBe('cancelado');
    expect(pasos).toEqual([]);
  });

  it('si MT5 no se cierra no lanza otro encima', async () => {
    const { bots, pasos } = crear({ cierra: false });
    await bots.instalar(PEDIDO);
    await bots.probar({ nombre: 'Cruce' });
    expect((await terminar(bots)).motivo).toMatch(/no se cerró/);
    expect(pasos).not.toContain('lanzar');
  });

  it('un bot que no existe nombra los que hay', async () => {
    const { bots } = crear();
    await bots.instalar(PEDIDO);
    await expect(bots.probar({ nombre: 'Otro' })).rejects.toThrow(/Los que hay: Cruce/);
  });
});

describe('operar', () => {
  it('muestra cuenta, símbolo y lote, y compila el bot atado a esa cuenta', async () => {
    const { bots, carteles } = crear({ alLanzar: () => latido() });
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    expect(await terminar(bots)).toMatchObject({ fase: 'listo', resultado: { cuenta: '77', puede_abrir_operaciones: true } });
    expect(carteles[0]!.detalle).toMatch(/Cuenta: 77 \(DEMO\)[\s\S]*EURUSD[\s\S]*Lote: 0.1[\s\S]*nunca se probó/);
    expect(readFileSync(join(experts, 'Cruce.mq5'), 'utf8')).toContain('InpCuenta = 77;');
  });

  it('en una cuenta real opera y lo dice, con la traba de demo apagada', async () => {
    const { bots, carteles } = crear({ demo: false, alLanzar: () => latido() });
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    await terminar(bots);
    expect(carteles[0]!.detalle).toMatch(/Cuenta: 77 \(REAL, DINERO REAL\)/);
    const codigo = readFileSync(join(experts, 'Cruce.mq5'), 'utf8');
    expect(codigo).toContain('InpCuenta = 77;');
    expect(codigo).toMatch(/InpSoloDemo = false;/);
  });

  it('si la estrategia activa no lo deja, no llega ni a preguntar', async () => {
    const { bots, carteles } = crear({ verificarBot: async () => ['EURUSD no está entre los activos de la estrategia (US30).'] });
    await bots.instalar(PEDIDO);
    await expect(bots.operar({ nombre: 'Cruce' })).rejects.toThrow(/no está entre los activos/);
    expect(carteles).toEqual([]);
  });

  it('sin la confirmación no toca nada', async () => {
    const { bots, pasos } = crear({ acepta: false });
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    expect((await terminar(bots)).fase).toBe('cancelado');
    expect(pasos).toEqual([]);
  });

  it('si cambió la cuenta después del cartel, no lo pone', async () => {
    const { bots, pasos, cuenta } = crear();
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    cuenta.cuentaActiva = '88';
    const trabajo = await terminar(bots);
    expect(trabajo.motivo).toMatch(/Confirmaste la cuenta 77/);
    expect(pasos).not.toContain('lanzar');
  });

  it('avisa si MT5 tiene apagado Algo Trading', async () => {
    const { bots } = crear({ alLanzar: () => latido({ habilitado: 'no' }) });
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    expect((await terminar(bots)).resultado).toMatchObject({ puede_abrir_operaciones: false, aviso: expect.stringMatching(/Algo Trading/) });
  });

  it('cuenta el motivo si el bot se negó a arrancar', async () => {
    const { bots } = crear({ alLanzar: () => latido({ estado: 'error', motivo: 'la cuenta no es demo' }) });
    await bots.instalar(PEDIDO);
    await bots.operar({ nombre: 'Cruce' });
    expect((await terminar(bots)).motivo).toMatch(/no arrancó: la cuenta no es demo/);
  });
});

describe('detener y estado', () => {
  it('un latido viejo no cuenta como operando', async () => {
    const { bots } = crear();
    await bots.instalar(PEDIDO);
    latido();
    expect(await bots.estado()).toMatchObject({ bots: [{ nombre: 'Cruce', operando: true, cuenta: '77' }] });
    const viejo = new Date(Date.now() - 60_000);
    utimesSync(join(comun, 'Cruce.estado.txt'), viejo, viejo);
    expect(await bots.estado()).toMatchObject({ bots: [{ operando: false }] });
    await expect(bots.detener({ nombre: 'Cruce' })).resolves.toMatchObject({ estaba_operando: false });
  });

  it('si el bot no contesta lo dice y no deja la orden puesta', async () => {
    const { bots } = crear();
    latido();
    await expect(bots.detener({ nombre: 'Cruce' })).rejects.toThrow(/Sacalo a mano/);
    expect(existsSync(join(comun, 'Cruce.detener'))).toBe(false);
  });
});

describe('cargar un EA de un archivo y verlo en el panel', () => {
  const guardar = (nombre: string, magico: number) => {
    const ruta = join(raiz, `${nombre}.mq5`);
    writeFileSync(ruta, `input double InpRiesgoPct = 0.5;\ninput long InpMagic = ${magico};\nvoid OnTick() {}\n`);
    return ruta;
  };

  it('lo compila adaptado, sin inventarle un lote', async () => {
    const { bots } = crear();
    const r = await bots.cargar({ archivo: guardar('Mio', 5), simbolo: 'US30', temporalidad: 'M1' });
    expect(r).toMatchObject({ ok: true, nombre: 'Mio', estrategia: expect.stringContaining('InpRiesgoPct=0.5') });
    expect(readFileSync(join(experts, 'Mio.mq5'), 'utf8')).toContain('QT_MotivoParaNoArrancar');
    expect(JSON.parse(readFileSync(join(experts, 'Mio.ficha.json'), 'utf8'))).not.toHaveProperty('lote');
  });

  it('no acepta dos bots con el mismo número mágico ni un .ex5', async () => {
    const { bots } = crear();
    await bots.cargar({ archivo: guardar('Uno', 5), simbolo: 'US30', temporalidad: 'M1' });
    await expect(bots.cargar({ archivo: guardar('Dos', 5), simbolo: 'US30', temporalidad: 'M1' })).rejects.toThrow(/número mágico/);
    await expect(bots.cargar({ archivo: join(raiz, 'x.ex5'), simbolo: 'US30', temporalidad: 'M1' })).rejects.toThrow(/\.mq5/);
  });

  it('el panel guarda lo leído y no mezcla cuentas', async () => {
    const { bots, cuenta } = crear();
    const puente = (bots as unknown as { deps: { puente: Record<string, unknown> } }).deps.puente;
    const enVivo = { neta: 12, operaciones: 3, ganadoras: 2, drawdown: 4, abiertas: 0, flotante: 0 };
    puente['resultados'] = async () => ({ cuenta: cuenta.cuentaActiva, resultados: { 5: enVivo } });
    await bots.cargar({ archivo: guardar('Mio', 5), simbolo: 'US30', temporalidad: 'M1' });
    const archivo = join(experts, 'Mio.ficha.json');
    const operada = (c: string) => writeFileSync(archivo, JSON.stringify({
      ...JSON.parse(readFileSync(archivo, 'utf8')), operacion: { cuenta: c, servidor: 'S', demo: true, desde: '' },
    }));
    operada('otra');
    expect(((await bots.panel()) as { bots: object[] }).bots[0]).not.toHaveProperty('enVivo');
    operada('77');
    expect(await bots.panel()).toMatchObject({ bots: [{ enVivo: { neta: 12 } }] });
    puente['disponible'] = async () => false;
    expect(await bots.panel()).toMatchObject({ bots: [{ enVivo: { neta: 12 } }], avisoResultados: expect.stringContaining('no está conectado') });
  });
});

it('con poco disco no baja ticks, y avisa cuánto falta', async () => {
  const { bots, carteles } = crear();
  await bots.instalar(PEDIDO);
  (bots as unknown as { deps: Record<string, unknown> }).deps['discoLibreGb'] = async () => 1.6;
  await expect(bots.probar({ nombre: 'Cruce', ticks_reales: true })).rejects.toThrow(/1\.6 GB libres/);
  expect(carteles).toHaveLength(0);
});

describe('código del EA comprimido por el motor', () => {
  it('acepta codigo_gz y codigo plano', async () => {
    const { codigoDelPedido } = await import('../electron/main/trader/bots-mt5.js');
    const { gzipSync } = await import('node:zlib');
    const codigo = 'void OnTick() {}';
    expect(codigoDelPedido({ codigo_gz: gzipSync(codigo).toString('base64') })).toBe(codigo);
    expect(codigoDelPedido({ codigo })).toBe(codigo);
  });
});
