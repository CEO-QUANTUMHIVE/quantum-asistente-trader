import { describe, expect, it, vi } from 'vitest';
import { ConexionesTrader } from '../electron/main/trader/conexiones.js';

function navegador() {
  return { abrir: vi.fn(async () => 'ok') };
}

describe('ConexionesTrader', () => {
  it('abre TradingView Web dentro del Navegador Quantum', async () => {
    const web = navegador();
    const conexiones = new ConexionesTrader({ navegador: web as never });

    const estado = await conexiones.conectarTradingViewWeb();

    expect(web.abrir).toHaveBeenCalledWith('https://www.tradingview.com/chart/');
    expect(estado.tradingViewWeb.estado).toBe('conectado');
  });

  it('reconoce TradingView Desktop solo si el canal CDP responde', async () => {
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      fetchImpl: vi.fn(async () => Response.json([
        { type: 'page', url: 'https://www.tradingview.com/chart/ABC/' },
      ])) as never,
    });

    const estado = await conexiones.conectarTradingViewDesktop();

    expect(estado.tradingViewDesktop.estado).toBe('conectado');
  });

  it('no confunde otro navegador en el mismo puerto con TradingView Desktop', async () => {
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      candidatosTradingView: [],
      buscarCandidatosStore: vi.fn(async () => []),
      fetchImpl: vi.fn(async () => Response.json([
        { type: 'page', url: 'https://example.com/' },
      ])) as never,
    });

    const estado = await conexiones.conectarTradingViewDesktop();

    expect(estado.tradingViewDesktop.estado).toBe('requiere_accion');
  });

  it('encuentra TradingView instalado via Microsoft Store cuando no esta en rutas estaticas', async () => {
    const iniciarProceso = vi.fn();
    const copiaLocal = 'C:\\Users\\quien\\AppData\\Local\\QuantumTrader\\TradingViewCDP\\TradingView.exe';
    let cdpDisponible = false;
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      candidatosTradingView: [],
      buscarCandidatosStore: vi.fn(async () => [
        'C:\\Program Files\\WindowsApps\\TradingView.Desktop_3.3.0.7992_x64__n534cwy3pjxzj\\TradingView.exe',
      ]),
      // La app de la Store no se ejecuta desde WindowsApps: se lanza una copia.
      prepararEjecutableTradingView: vi.fn(async () => copiaLocal),
      iniciarProceso: (archivo: string, args: string[]) => {
        iniciarProceso(archivo, args);
        cdpDisponible = true;
      },
      fetchImpl: vi.fn(async () => {
        if (cdpDisponible) {
          return Response.json([{ type: 'page', url: 'https://www.tradingview.com/chart/' }]);
        }
        return new Response('', { status: 503 });
      }) as never,
    });

    const estado = await conexiones.conectarTradingViewDesktop();

    expect(iniciarProceso).toHaveBeenCalledWith(copiaLocal, [
      '--remote-debugging-port=9222',
      '--no-sandbox',
      '--disable-gpu-sandbox',
    ]);
    expect(estado.tradingViewDesktop.estado).toBe('conectado');
  }, 15_000);

  it('muestra la cuenta activa que informa el puente MT5 de la VM', async () => {
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      mt5BridgeUrl: 'http://127.0.0.1:8765',
      fetchImpl: vi.fn(async () =>
        Response.json({ cuentas: ['1001', '1002'], cuentaActiva: '1002' }),
      ) as never,
    });

    const estado = await conexiones.conectarMt5();

    expect(estado.mt5.estado).toBe('conectado');
    expect(estado.mt5.cuentas).toEqual(['1001', '1002']);
    expect(estado.mt5.cuentaActiva).toBe('1002');
    expect(estado.mt5.detalle).toContain('1002');
  });

  it('inicia el acompañante local incluido en la aplicación', async () => {
    const mt5Local = {
      iniciar: vi.fn(async () => ({
        cuentas: ['9001'], cuentaActiva: '9001', demo: true, conectado: true,
      })),
    };
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      mt5Local: mt5Local as never,
      detectarTerminalMt5: vi.fn(async () => 'C:\\Program Files\\MetaTrader 5\\terminal64.exe'),
    });

    const estado = await conexiones.conectarMt5();

    expect(mt5Local.iniciar).toHaveBeenCalledOnce();
    expect(mt5Local.iniciar).toHaveBeenCalledWith('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    expect(estado.mt5.estado).toBe('conectado');
    expect(estado.mt5.detalle).toContain('Cuenta demo 9001');
  });

  it('conecta MT5 instalado aunque el terminal no esté abierto todavía', async () => {
    // El puente levanta el terminal por su cuenta, así que no le pedimos al
    // usuario que lo abra antes: alcanza con que MT5 esté instalado.
    const mt5Local = {
      iniciar: vi.fn(async () => ({ cuentas: ['123'], cuentaActiva: '123', demo: true })),
    };
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      mt5Local: mt5Local as never,
      detectarTerminalMt5: vi.fn(async () => null),
      buscarTerminalesMt5Instalados: vi.fn(async () => [
        'C:\\Program Files\\MetaTrader 5\\terminal64.exe',
        'C:\\Program Files\\MetaTrader 5 IC Markets Global\\terminal64.exe',
      ]),
    });

    const estado = await conexiones.conectarMt5();

    expect(mt5Local.iniciar).toHaveBeenCalledWith('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    expect(estado.mt5.estado).toBe('conectado');
    expect(estado.mt5.cuentaActiva).toBe('123');
  });

  it('pide instalar MT5 sólo cuando no hay ninguno en el equipo', async () => {
    const mt5Local = {
      iniciar: vi.fn(async () => ({ cuentas: [] })),
    };
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      mt5Local: mt5Local as never,
      detectarTerminalMt5: vi.fn(async () => null),
      buscarTerminalesMt5Instalados: vi.fn(async () => []),
    });

    const estado = await conexiones.conectarMt5();

    expect(mt5Local.iniciar).not.toHaveBeenCalled();
    expect(estado.mt5.estado).toBe('requiere_accion');
    expect(estado.mt5.detalle).toContain('instalado');
  });

  it('ignora la copia liveupdate de la auto-actualización y usa la instalación real', async () => {
    // Mientras MT5 se auto-actualiza aparece un terminal64.exe transitorio en
    // ...\liveupdate\. Pasar esa ruta a --path hace fallar el enlace del puente,
    // así que hay que preferir siempre la instalación real.
    const mt5Local = {
      iniciar: vi.fn(async () => ({ cuentas: ['55'], cuentaActiva: '55', demo: true })),
    };
    const conexiones = new ConexionesTrader({
      navegador: navegador() as never,
      mt5Local: mt5Local as never,
      detectarTerminalMt5: vi.fn(async () =>
        'C:\\Users\\quien\\AppData\\Roaming\\MetaQuotes\\Terminal\\D0E8FOO\\liveupdate\\terminal64.exe'),
      buscarTerminalesMt5Instalados: vi.fn(async () => [
        'C:\\Program Files\\MetaTrader 5\\terminal64.exe',
      ]),
    });

    const estado = await conexiones.conectarMt5();

    expect(mt5Local.iniciar).toHaveBeenCalledWith('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    expect(mt5Local.iniciar).not.toHaveBeenCalledWith(expect.stringContaining('liveupdate'));
    expect(estado.mt5.estado).toBe('conectado');
  });

  describe('la vida real del cartel de MetaTrader 5', () => {
    function conTerminal(listarProcesos: () => Promise<string>) {
      return new ConexionesTrader({
        navegador: navegador() as never,
        mt5Local: {
          iniciar: vi.fn(async () => ({ cuentas: ['9001'], cuentaActiva: '9001', demo: true })),
        } as never,
        detectarTerminalMt5: vi.fn(async () => 'C:\\Program Files\\MetaTrader 5\\terminal64.exe'),
        listarProcesos: vi.fn(listarProcesos),
      });
    }

    it('deja de decir listo cuando el terminal se cierra', async () => {
      let abierto = true;
      const conexiones = conTerminal(async () =>
        abierto ? '"terminal64.exe","1234","Servicio de memoria","12.345 K"' : 'INFO: No hay tareas que coincidan',
      );

      await conexiones.conectarMt5();
      expect(conexiones.actual().mt5.estado).toBe('conectado');

      abierto = false;
      const estado = await conexiones.comprobarVida();

      expect(estado.mt5.estado).toBe('requiere_accion');
      expect(estado.mt5.detalle).toContain('Conectar');
      expect(estado.mt5.detalle).toContain('MetaTrader 5');
    });

    it('no toca el estado mientras el terminal siga abierto', async () => {
      const conexiones = conTerminal(async () => '"terminal64.exe","1234"');

      await conexiones.conectarMt5();
      const estado = await conexiones.comprobarVida();

      expect(estado.mt5.estado).toBe('conectado');
      expect(estado.mt5.cuentaActiva).toBe('9001');
    });

    it('no inventa un estado para lo que nunca se conectó', async () => {
      const conexiones = conTerminal(async () => 'INFO: No hay tareas que coincidan');

      const estado = await conexiones.comprobarVida();

      expect(estado.mt5.estado).toBe('desconectado');
    });
  });
});
