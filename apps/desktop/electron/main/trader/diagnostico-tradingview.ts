/**
 * Congela un snapshot de versiones y flags relacionados al workaround de
 * TradingView Desktop (Bloque 1, item 8): para saber que cambio el dia que
 * algo se rompa, sin tener que reconstruirlo a mano revisando maquinas.
 * Sólo instrumentación — nada de análisis todavía.
 *
 * No toca el workaround MSIX/copia local/--no-sandbox; sólo lo describe.
 * Ver tradingview-copia-local.ts y CLAUDE.md ("TradingView Desktop es MSIX").
 */
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { hostname, release, version as versionSistema } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ARGUMENTOS_CDP } from './tradingview-copia-local.js';

const ejecutarArchivoPorDefecto = promisify(execFile);

export interface DiagnosticoTradingView {
  generado: string;
  windows: { release: string; version: string; hostname: string };
  electron: string;
  node: string;
  app: string;
  cdp: { puerto: number; flags: string[]; version: unknown | null };
  tradingview: { version: string | null; paquete: string | null; instalacion: string | null };
}

type EjecutarArchivo = (
  archivo: string,
  args: string[],
) => Promise<{ stdout: string }>;

export interface DepsDiagnostico {
  fetchImpl?: typeof fetch;
  ejecutarArchivo?: EjecutarArchivo;
  rutaArchivo?: string;
  /** Inyectable para tests: evita que la funcion toque `app` fuera de Electron real. */
  appVersion?: string;
}

async function versionCdp(fetchImpl: typeof fetch): Promise<unknown | null> {
  try {
    const respuesta = await fetchImpl('http://127.0.0.1:9222/json/version', {
      signal: AbortSignal.timeout(1500),
    });
    if (!respuesta.ok) return null;
    return await respuesta.json();
  } catch {
    return null;
  }
}

async function paqueteTradingView(
  ejecutarArchivo: EjecutarArchivo,
): Promise<DiagnosticoTradingView['tradingview']> {
  try {
    const { stdout } = await ejecutarArchivo('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-AppxPackage -Name "*TradingView*" | Select-Object -First 1 ' +
        'Version,PackageFullName,InstallLocation | ConvertTo-Json -Compress',
    ]);
    const datos = JSON.parse(stdout.trim() || '{}') as {
      Version?: string;
      PackageFullName?: string;
      InstallLocation?: string;
    };
    return {
      version: datos.Version ?? null,
      paquete: datos.PackageFullName ?? null,
      instalacion: datos.InstallLocation ?? null,
    };
  } catch {
    return { version: null, paquete: null, instalacion: null };
  }
}

export function rutaDiagnosticoPorDefecto(): string {
  return join(app.getPath('userData'), 'diagnostico-tradingview.json');
}

/**
 * Genera el snapshot y lo escribe en disco, conservando el anterior como
 * ".anterior.json" para poder diffear "que cambio" sin infraestructura extra.
 */
export async function generarDiagnosticoTradingView(
  deps: DepsDiagnostico = {},
): Promise<DiagnosticoTradingView> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const ejecutarArchivo = deps.ejecutarArchivo ?? ejecutarArchivoPorDefecto;
  const ruta = deps.rutaArchivo ?? rutaDiagnosticoPorDefecto();

  const [cdp, tradingview] = await Promise.all([
    versionCdp(fetchImpl),
    paqueteTradingView(ejecutarArchivo),
  ]);

  const diagnostico: DiagnosticoTradingView = {
    generado: new Date().toISOString(),
    windows: { release: release(), version: versionSistema(), hostname: hostname() },
    electron: process.versions.electron ?? '',
    node: process.versions.node,
    app: deps.appVersion ?? (app.isReady() ? app.getVersion() : ''),
    cdp: { puerto: 9222, flags: [...ARGUMENTOS_CDP], version: cdp },
    tradingview,
  };

  await mkdir(dirname(ruta), { recursive: true });
  try {
    await rename(ruta, ruta.replace(/\.json$/, '.anterior.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await writeFile(ruta, JSON.stringify(diagnostico, null, 2), 'utf8');

  return diagnostico;
}
