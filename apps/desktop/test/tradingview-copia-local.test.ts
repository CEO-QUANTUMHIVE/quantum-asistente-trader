import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ConexionesTrader } from '../electron/main/trader/conexiones.js';
import { motivoDeSalida, permitirLecturaAislada } from '../electron/main/trader/tradingview-copia-local.js';

describe('copia local de TradingView', () => {
  it.runIf(process.platform === 'win32')('da sólo lectura a las apps aisladas, también en los archivos', async () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'qh tv '));
    try {
      const exe = join(carpeta, 'TradingView.exe');
      writeFileSync(exe, '');
      await permitirLecturaAislada(carpeta);
      const sddl = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Acl '${exe}').Sddl`], { encoding: 'utf8' });
      // AC = ALL APPLICATION PACKAGES; 0x1200a9 = leer y ejecutar.
      expect(sddl).toMatch(/\(A;ID;0x1200a9;;;AC\)/);
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
  }, 20_000);

  it('saca del log la línea que explica el cierre', () => {
    expect(motivoDeSalida('Initializing LoggerService\n[15804:1218/202309.405:FATAL:install_dir_access.cc:52] Sandboxed processes cannot read X\n'))
      .toBe('Sandboxed processes cannot read X');
    expect(motivoDeSalida('')).toBe('sin detalle');
  });

  it('si TradingView se cierra solo lo dice, en vez de culpar a una ventana abierta', async () => {
    const abrirGrafico = vi.fn(async () => false);
    const conexiones = new ConexionesTrader({
      navegador: { abrir: vi.fn() } as never,
      fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed'); }) as never,
      candidatosTradingView: [process.execPath],
      buscarCandidatosStore: async () => [],
      prepararEjecutableTradingView: async () => process.execPath,
      iniciarProceso: () => ({ exitCode: 3 }),
      abrirGraficoPorDefecto: abrirGrafico as never,
    });
    const { tradingViewDesktop } = await conexiones.conectarTradingViewDesktop();
    expect(tradingViewDesktop.estado).toBe('error');
    expect(tradingViewDesktop.detalle).toContain('se cerró al arrancar');
    expect(abrirGrafico).not.toHaveBeenCalled();
  }, 10_000);
});
