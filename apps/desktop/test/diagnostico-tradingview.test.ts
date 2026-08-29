import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => ''),
    isReady: vi.fn(() => false),
    getVersion: vi.fn(() => ''),
  },
}));

import { generarDiagnosticoTradingView } from '../electron/main/trader/diagnostico-tradingview.js';

describe('generarDiagnosticoTradingView', () => {
  let dir: string;
  let ruta: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'qh-diagnostico-'));
    ruta = join(dir, 'diagnostico-tradingview.json');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('congela versiones, puerto CDP y flags sin tocar procesos reales', async () => {
    const ejecutarArchivo = vi.fn(async () => ({
      stdout: JSON.stringify({
        Version: '3.3.0.7992',
        PackageFullName: 'TradingView.Desktop_3.3.0.7992_x64__n534cwy3pjxzj',
        InstallLocation: 'C:\\Program Files\\WindowsApps\\TradingView.Desktop_3.3.0.7992_x64__n534cwy3pjxzj',
      }),
    }));
    const fetchImpl = vi.fn(async () =>
      Response.json({ Browser: 'Chrome/128.0.0.0', 'V8-Version': '12.8.374.32' }),
    );

    const diagnostico = await generarDiagnosticoTradingView({
      ejecutarArchivo,
      fetchImpl: fetchImpl as never,
      rutaArchivo: ruta,
      appVersion: '0.1.1',
    });

    expect(diagnostico.cdp.puerto).toBe(9222);
    expect(diagnostico.cdp.flags).toEqual([
      '--remote-debugging-port=9222',
      '--no-sandbox',
      '--disable-gpu-sandbox',
    ]);
    expect(diagnostico.cdp.version).toEqual({ Browser: 'Chrome/128.0.0.0', 'V8-Version': '12.8.374.32' });
    expect(diagnostico.tradingview.version).toBe('3.3.0.7992');
    expect(diagnostico.app).toBe('0.1.1');
    expect(diagnostico.node).toBe(process.versions.node);
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:9222/json/version', expect.anything());

    const enDisco = JSON.parse(await readFile(ruta, 'utf8'));
    expect(enDisco).toEqual(diagnostico);
  });

  it('sigue funcionando si TradingView no esta corriendo (CDP no responde)', async () => {
    const ejecutarArchivo = vi.fn(async () => ({ stdout: '{}' }));
    const fetchImpl = vi.fn(async () => { throw new Error('ECONNREFUSED'); });

    const diagnostico = await generarDiagnosticoTradingView({
      ejecutarArchivo,
      fetchImpl: fetchImpl as never,
      rutaArchivo: ruta,
      appVersion: '0.1.1',
    });

    expect(diagnostico.cdp.version).toBeNull();
    expect(diagnostico.tradingview.version).toBeNull();
  });

  it('conserva el snapshot anterior para poder diffear que cambio', async () => {
    const deps = {
      ejecutarArchivo: vi.fn(async () => ({ stdout: '{}' })),
      fetchImpl: vi.fn(async () => new Response('', { status: 500 })) as never,
      rutaArchivo: ruta,
      appVersion: '0.1.1',
    };

    await generarDiagnosticoTradingView(deps);
    const primero = JSON.parse(await readFile(ruta, 'utf8'));
    await generarDiagnosticoTradingView({ ...deps, appVersion: '0.1.2' });

    const anterior = JSON.parse(await readFile(ruta.replace(/\.json$/, '.anterior.json'), 'utf8'));
    const actual = JSON.parse(await readFile(ruta, 'utf8'));
    expect(anterior).toEqual(primero);
    expect(actual.app).toBe('0.1.2');
  });
});
