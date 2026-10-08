import { describe, expect, it, vi } from 'vitest';

import {
  RegistroAnalisis,
  mensajeDeBloqueo,
  VENTANA_ANALISIS_MS,
} from '../electron/main/trader/analisis-previo.js';
import { ServicioTrader } from '../electron/main/trader/servicio.js';

/**
 * El candado que evita que el asistente marque una entrada sin haber analizado.
 *
 * El caso real: marcó un long en el Dow con 30 minutos bajista y sin leer
 * una sola vela de la temporalidad de entrada, y cuando le preguntaron en qué
 * se basó contestó "en nada sólido". El manual de entonces decía que "dibujar
 * posición" era tan reversible como "dibujar un nivel" y por eso había que
 * hacerlo sin preguntar — ninguna instrucción frenaba nada, y acá está lo que
 * sí frena: el escritorio devuelve un error y no dibuja.
 */

function desktop() {
  return {
    disponible: vi.fn(async () => true),
    estadoGrafico: vi.fn(async () => ({ symbol: 'US30', resolution: '1' })),
    dibujarLongPosition: vi.fn(async () => ({ success: true })),
    dibujarShortPosition: vi.fn(async () => ({ success: true })),
  };
}

function servicioCon(d: Record<string, unknown>) {
  const mcp = { estaConfigurado: vi.fn(() => false), llamarHerramienta: vi.fn() };
  const memoria = { guardar: vi.fn(), buscar: vi.fn() };
  return new ServicioTrader(mcp as never, memoria as never, 'paper', d as never);
}

describe('RegistroAnalisis', () => {
  it('sin nada analizado bloquea y pide las dos lecturas', () => {
    const registro = new RegistroAnalisis();
    const veredicto = registro.veredicto('US30');

    expect(veredicto.motivo).toBe('sin-analisis');
    expect(veredicto.faltan).toHaveLength(2);
    expect(veredicto.faltan.join(' ')).toContain('trader_multi_temporalidad');
    expect(veredicto.faltan.join(' ')).toContain('trader_obtener_ohlcv');
  });

  it('sólo con contexto falta el análisis técnico de la temporalidad', () => {
    const registro = new RegistroAnalisis();
    registro.registrar('trader_multi_temporalidad', 'US30');
    const veredicto = registro.veredicto('US30');

    expect(veredicto.motivo).toBe('incompleto');
    expect(veredicto.faltan).toHaveLength(1);
    expect(veredicto.faltan[0]).toContain('trader_valores_indicadores');
  });

  it('sólo con velas falta el contexto de las mayores', () => {
    const registro = new RegistroAnalisis();
    registro.registrar('trader_obtener_ohlcv', 'US30');
    const veredicto = registro.veredicto('US30');

    expect(veredicto.motivo).toBe('incompleto');
    expect(veredicto.faltan).toHaveLength(1);
    expect(veredicto.faltan[0]).toContain('trader_multi_temporalidad');
  });

  it('con las dos lecturas habilita', () => {
    const registro = new RegistroAnalisis();
    registro.registrar('trader_multi_temporalidad', 'US30');
    registro.registrar('trader_valores_indicadores', 'US30');

    expect(registro.veredicto('US30').motivo).toBe('ok');
  });

  it('analizar un símbolo no habilita a otro: era justo el salto del caso real', () => {
    const registro = new RegistroAnalisis();
    registro.registrar('trader_multi_temporalidad', 'US30');
    registro.registrar('trader_obtener_ohlcv', 'US30');

    expect(registro.veredicto('EURUSD').motivo).toBe('sin-analisis');
    expect(registro.veredicto('US30').motivo).toBe('ok');
  });

  it('no distingue mayúsculas de minúsculas del símbolo', () => {
    const registro = new RegistroAnalisis();
    registro.registrar('trader_multi_temporalidad', '  us30 ');
    registro.registrar('trader_obtener_ohlcv', 'us30');

    expect(registro.veredicto('US30').motivo).toBe('ok');
  });

  it('vence el análisis viejo: un setup de hace dos horas no sirve para el precio de ahora', () => {
    let reloj = 1_000_000;
    const registro = new RegistroAnalisis(VENTANA_ANALISIS_MS, () => reloj);
    registro.registrar('trader_multi_temporalidad', 'US30');
    registro.registrar('trader_obtener_ohlcv', 'US30');

    expect(registro.veredicto('US30').motivo).toBe('ok');

    reloj += 11 * 60_000;
    const vencido = registro.veredicto('US30');
    expect(vencido.motivo).toBe('vencido');
    expect(vencido.minutosDesde).toBe(11);
  });

  it('otra lectura del mismo símbolo renueva la ventana', () => {
    let reloj = 1_000_000;
    const registro = new RegistroAnalisis(VENTANA_ANALISIS_MS, () => reloj);
    registro.registrar('trader_multi_temporalidad', 'US30');
    registro.registrar('trader_obtener_ohlcv', 'US30');

    reloj += VENTANA_ANALISIS_MS - 1;
    registro.registrar('trader_multi_temporalidad', 'US30');
    reloj += VENTANA_ANALISIS_MS - 1;

    expect(registro.veredicto('US30').motivo).toBe('ok');
  });

  it('el error dice exactamente qué llamada falta y en qué orden', () => {
    const registro = new RegistroAnalisis();
    const mensaje = mensajeDeBloqueo('US30', registro.veredicto('US30'));

    expect(mensaje).toContain('US30');
    expect(mensaje).toContain('trader_multi_temporalidad');
    expect(mensaje).toContain('trader_obtener_ohlcv');
    expect(mensaje).toContain('1)');
    expect(mensaje).toContain('2)');
    // Tiene que decir qué hacer con el análisis, no sólo negar.
    expect(mensaje).toContain('Mostrale al usuario');
  });
});

describe('el candado de entrada en el servicio', () => {
  it('se niega a dibujar un long si nadie analizó el símbolo', async () => {
    const d = desktop();
    const servicio = servicioCon(d);

    await expect(
      servicio.dibujarLongPosition({ entrada: 51220, sl: 51180, ratio: 2 }),
    ).rejects.toThrow(/todavía no analicé ese símbolo/);

    expect(d.dibujarLongPosition).not.toHaveBeenCalled();
  });

  it('se niega a dibujar un short si nadie analizó el símbolo', async () => {
    const d = desktop();
    const servicio = servicioCon(d);

    await expect(
      servicio.dibujarShortPosition({ entrada: 51220, sl: 51260, ratio: 2 }),
    ).rejects.toThrow(/No marco ninguna entrada/);

    expect(d.dibujarShortPosition).not.toHaveBeenCalled();
  });

  it('después de las dos lecturas dibuja', async () => {
    const d = desktop();
    const servicio = servicioCon(d);

    await servicio.registrarAnalisis('trader_multi_temporalidad');
    await servicio.registrarAnalisis('trader_obtener_ohlcv');

    await expect(
      servicio.dibujarLongPosition({ entrada: 51220, sl: 51180, ratio: 2 }),
    ).resolves.toEqual({ success: true });
    expect(d.dibujarLongPosition).toHaveBeenCalledWith(51220, 51180, 51300, 'Long');
  });

  it('con una sola lectura el error nombra la que falta', async () => {
    const d = desktop();
    const servicio = servicioCon(d);

    await servicio.registrarAnalisis('trader_multi_temporalidad');

    await expect(
      servicio.dibujarLongPosition({ entrada: 51220, sl: 51180, ratio: 2 }),
    ).rejects.toThrow(/trader_obtener_ohlcv o trader_valores_indicadores/);
    expect(d.dibujarLongPosition).not.toHaveBeenCalled();
  });

  it('si el símbolo cambió después del análisis, vuelve a bloquear', async () => {
    const d = desktop();
    const servicio = servicioCon(d);

    await servicio.registrarAnalisis('trader_multi_temporalidad');
    await servicio.registrarAnalisis('trader_obtener_ohlcv');

    // Cambió el gráfico: ahora hay que analizar el símbolo nuevo.
    d.estadoGrafico = vi.fn(async () => ({ symbol: 'XAUUSD', resolution: '1' }));

    await expect(
      servicio.dibujarLongPosition({ entrada: 4000, sl: 3990, ratio: 2 }),
    ).rejects.toThrow(/XAUUSD/);
    expect(d.dibujarLongPosition).not.toHaveBeenCalled();
  });

  it('si no hay gráfico legible, el candado se aparta y deja el error del dibujo', async () => {
    // Sin TradingView no se dibuja igual, y el error útil es ese: hablar de
    // análisis cuando no hay nada conectado sólo confunde.
    const d = { ...desktop(), estadoGrafico: undefined };
    const servicio = servicioCon(d);

    await expect(
      servicio.dibujarLongPosition({ entrada: 100, sl: 90, ratio: 2 }),
    ).resolves.toEqual({ success: true });
    expect(d.dibujarLongPosition).toHaveBeenCalled();
  });

  it('si el estado del gráfico falla, tampoco frena: el dibujo dará su error', async () => {
    const d = desktop();
    d.estadoGrafico = vi.fn(async () => {
      throw new Error('sin gráfico');
    });
    const servicio = servicioCon(d);

    await expect(
      servicio.dibujarLongPosition({ entrada: 100, sl: 90, ratio: 2 }),
    ).resolves.toEqual({ success: true });
  });

  it('las validaciones de los números siguen corriendo', async () => {
    const d = desktop();
    const servicio = servicioCon(d);
    await servicio.registrarAnalisis('trader_multi_temporalidad');
    await servicio.registrarAnalisis('trader_obtener_ohlcv');

    // Un long con el stop arriba: el candado está abierto, esto falla por los precios.
    await expect(
      servicio.dibujarLongPosition({ entrada: 53180, sl: 53532, tp: 53000 }),
    ).rejects.toThrow(/sl < entrada < tp/);
    expect(d.dibujarLongPosition).not.toHaveBeenCalled();
  });
});
