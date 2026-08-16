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
      fetchImpl: vi.fn(async () => Response.json(
        { error: 'MT5 no pudo inicializarse: (-10005, "IPC timeout")' },
        { status: 409 },
      )) as never,
    });

    const fallo = expect(mt5.iniciar()).rejects.toThrow(/IPC timeout/);
    await vi.advanceTimersByTimeAsync(15_000);
    await fallo;
  });

  it('pasa la ruta del terminal al puente cuando se la damos', async () => {
    vi.useFakeTimers();
    const iniciarProceso = vi.fn(() => procesoVivo());
    let llamadas = 0;
    const mt5 = new Mt5Local({
      ejecutable: process.execPath,
      iniciarProceso: iniciarProceso as never,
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
});
