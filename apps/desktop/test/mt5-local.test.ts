import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mt5Local } from '../electron/main/trader/mt5-local.js';

/** Proceso mínimo que simula el puente vivo sin responder /health. */
function procesoVivo() {
  return { exitCode: null, stderr: null, kill: vi.fn() };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Mt5Local', () => {
  it('propaga el motivo real cuando el puente responde pero MT5 no inicializa', async () => {
    vi.useFakeTimers();
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: vi.fn(() => procesoVivo()) as never,
      liberarPuerto: vi.fn(async () => {}) as never,
      fetchImpl: vi.fn(async () => Response.json(
        { error: 'MT5 no pudo inicializarse: (-10005, "IPC timeout")' },
        { status: 409 },
      )) as never,
    });

    const fallo = expect(mt5.iniciar()).rejects.toThrow(/IPC timeout/);
    // El tope real es de 45 s: el puente frío puede tardar más de 15 s.
    await vi.advanceTimersByTimeAsync(50_000);
    await fallo;
  });

  it('pasa la ruta del terminal al puente cuando se la damos', async () => {
    vi.useFakeTimers();
    const iniciarProceso = vi.fn(() => procesoVivo());
    let llamadas = 0;
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: iniciarProceso as never,
      liberarPuerto: vi.fn(async () => {}) as never,
      fetchImpl: vi.fn(async () => {
        llamadas += 1;
        // La primera consulta ocurre antes de lanzar el puente: debe fallar.
        return llamadas === 1
          ? Response.json({ error: 'sin puente' }, { status: 503 })
          : Response.json({ cuentas: ['1'], cuentaActiva: '1', demo: true });
      }) as never,
    });

    const listo = mt5.iniciar('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    await vi.advanceTimersByTimeAsync(2_000);
    await listo;

    expect(iniciarProceso).toHaveBeenCalledWith(
      process.execPath,
      expect.arrayContaining(['--path', 'C:\\Program Files\\MetaTrader 5\\terminal64.exe']),
    );
  });

  it('libera el puerto que dejó tomado un puente de otra corrida', async () => {
    vi.useFakeTimers();
    const liberarPuerto = vi.fn(async () => {});
    let llamadas = 0;
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: vi.fn(() => procesoVivo()) as never,
      liberarPuerto: liberarPuerto as never,
      fetchImpl: vi.fn(async () => {
        llamadas += 1;
        // Un puente huérfano de una corrida anterior responde 401: su token
        // ya no es el nuestro y el puerto sigue tomado.
        return llamadas === 1
          ? Response.json({ error: 'Canal local no autorizado.' }, { status: 401 })
          : Response.json({ cuentas: ['5'], cuentaActiva: '5', demo: true });
      }) as never,
    });

    const listo = mt5.iniciar('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(listo).resolves.toMatchObject({ cuentaActiva: '5' });
    expect(liberarPuerto).toHaveBeenCalledWith(18765);
  });

  it('no toca el puerto ni relanza nada cuando ya hay un puente sano', async () => {
    vi.useFakeTimers();
    const liberarPuerto = vi.fn(async () => {});
    const iniciarProceso = vi.fn(() => procesoVivo());
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: iniciarProceso as never,
      liberarPuerto: liberarPuerto as never,
      fetchImpl: vi.fn(async () =>
        Response.json({ cuentas: ['9'], cuentaActiva: '9', demo: true }),
      ) as never,
    });

    await expect(mt5.iniciar()).resolves.toMatchObject({ cuentaActiva: '9' });
    expect(liberarPuerto).not.toHaveBeenCalled();
    expect(iniciarProceso).not.toHaveBeenCalled();
  });

  it('mata el proceso hijo cuando se agota el tiempo sin enlazar', async () => {
    vi.useFakeTimers();
    const proceso = procesoVivo();
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: vi.fn(() => proceso) as never,
      liberarPuerto: vi.fn(async () => {}) as never,
      fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed'); }) as never,
    });

    const fallo = expect(mt5.iniciar()).rejects.toThrow(/no pudo enlazarse/);
    await vi.advanceTimersByTimeAsync(50_000);
    await fallo;
    expect(proceso.kill).toHaveBeenCalled();
  });

  it('sigue esperando después de los 10 segundos viejos cuando el puente tarda', async () => {
    vi.useFakeTimers();
    let llamadas = 0;
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: vi.fn(() => procesoVivo()) as never,
      liberarPuerto: vi.fn(async () => {}) as never,
      fetchImpl: vi.fn(async () => {
        llamadas += 1;
        // Las 14 primeras consultas fallan: el puente frío tarda más de lo
        // que esperaba la ventana vieja de 10 intentos (10 s).
        if (llamadas <= 14) throw new TypeError('fetch failed');
        return Response.json({ cuentas: ['7'], cuentaActiva: '7', demo: true });
      }) as never,
    });

    const listo = mt5.iniciar('C:\\Program Files\\MetaTrader 5\\terminal64.exe');
    const asercion = expect(listo).resolves.toMatchObject({ cuentaActiva: '7' });
    await vi.advanceTimersByTimeAsync(12_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await asercion;
  });

  // Con procesos de verdad: el puente empaquetado es un lanzador con un hijo, y
  // matar sólo al lanzador dejaba al hijo vivo después de cerrar la app.
  it.runIf(process.platform === 'win32')('al cerrar mata al puente hijo y deja vivo el terminal que abrió', async () => {
    let hijo = 0;
    let terminal = 0;
    // Hace de terminal MT5: otro nombre de proceso, lanzado por el puente.
    const puente = `const t=require('child_process').spawn('ping',['-n','60','127.0.0.1'],{detached:true,stdio:'ignore'});`
      + 'console.log(process.pid+String.fromCharCode(32)+t.pid);setInterval(Date,1e3)';
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      // El lanzador es cmd y no node: node se lleva a sus hijos al morir, y el
      // test pasaba igual sin el arreglo.
      iniciarProceso: () => {
        const lanzador: ChildProcess = spawn(
          'cmd.exe',
          ['/c', 'node', '-e', puente],
          { stdio: 'pipe', windowsHide: true },
        );
        lanzador.stdout?.on('data', (d: Buffer) => {
          [hijo = 0, terminal = 0] = d.toString().trim().split(' ').map(Number);
        });
        return lanzador;
      },
      liberarPuerto: async () => {},
      fetchImpl: vi.fn(async () => {
        if (!hijo) throw new TypeError('fetch failed');
        return Response.json({ cuentas: ['1'] });
      }) as never,
    });
    await mt5.iniciar();
    expect(() => process.kill(hijo, 0)).not.toThrow();

    mt5.cerrar();
    await vi.waitFor(() => expect(() => process.kill(hijo, 0)).toThrow(), { timeout: 3_000 });
    expect(() => process.kill(terminal, 0)).not.toThrow();
    process.kill(terminal);
  }, 20_000);
});
