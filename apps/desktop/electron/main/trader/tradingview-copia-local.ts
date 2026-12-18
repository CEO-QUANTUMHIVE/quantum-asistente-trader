import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const ejecutarArchivo = promisify(execFile);

/**
 * Windows no deja ejecutar el binario de un paquete MSIX con argumentos propios:
 * `--remote-debugging-port` se pierde por AppsFolder y `Invoke-CommandInDesktopPackage`
 * devuelve 0x800704C7. Sí permite leer los archivos por ruta exacta, así que copiamos
 * el paquete fuera de WindowsApps y lanzamos esa copia, que es un Electron común.
 *
 * Fuera del contenedor MSIX el sandbox de Chromium no arranca (el proceso GPU muere con
 * 0x80000003 y los renderers quedan en pantalla de crash), por eso los dos flags extra.
 */
export const ARGUMENTOS_CDP = [
  '--remote-debugging-port=9222',
  '--no-sandbox',
  '--disable-gpu-sandbox',
];

const MARCADOR = '.origen-quantum';

export function carpetaCopiaLocal(): string {
  const base = process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.';
  return join(base, 'QuantumTrader', 'TradingViewCDP');
}

/** Ruta de instalación del paquete MSIX de TradingView, o null si no está instalado. */
export async function ubicacionPaqueteTradingView(): Promise<string | null> {
  try {
    const { stdout } = await ejecutarArchivo('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      '(Get-AppxPackage -Name "*TradingView*").InstallLocation',
    ]);
    const ruta = stdout.split(/\r?\n/).find((linea) => linea.trim())?.trim();
    return ruta && existsSync(join(ruta, 'TradingView.exe')) ? ruta : null;
  } catch {
    return null;
  }
}

/**
 * Deja que las apps aisladas de Windows LEAN la copia (nunca escribirla).
 *
 * El Electron de TradingView 3.5.1 aborta al arrancar si su carpeta tiene un
 * permiso de AppContainer y no el de ALL APPLICATION PACKAGES (S-1-15-2-1).
 * La copia hereda ese permiso de AppData\\Local en las PCs donde otra app lo
 * agregó. Sólo va sobre la copia: los permisos de WindowsApps no se tocan.
 */
export async function permitirLecturaAislada(carpeta: string): Promise<void> {
  try {
    await ejecutarArchivo('icacls.exe', [carpeta, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)'], { windowsHide: true });
  } catch (error) {
    // No frena: en la mayoría de las PCs no hace falta. Si hacía falta,
    // TradingView se cierra y `conectarTradingViewDesktop` muestra el motivo.
    process.stderr.write(`[tradingview] icacls falló: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

/** Saca del log de TradingView la línea que explica por qué se cerró. */
export function motivoDeSalida(log: string): string {
  const lineas = log.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const fatal = lineas.filter((l) => /FATAL/.test(l)).at(-1) ?? lineas.at(-1);
  return fatal?.replace(/^\[[^\]]*\]\s*/, '') ?? 'sin detalle';
}

/**
 * Deja una copia ejecutable del paquete y devuelve la ruta del exe.
 * Recopia sólo si cambió la versión instalada, para no repetir 400 MB en cada arranque.
 */
export async function asegurarCopiaLocal(rutaPaquete: string): Promise<string> {
  const destino = carpetaCopiaLocal();
  const exe = join(destino, 'TradingView.exe');
  const marcador = join(destino, MARCADOR);

  if (existsSync(exe) && existsSync(marcador)) {
    try {
      if (readFileSync(marcador, 'utf8').trim() === rutaPaquete) {
        await permitirLecturaAislada(destino);
        return exe;
      }
    } catch {}
  }

  mkdirSync(destino, { recursive: true });
  try {
    await ejecutarArchivo('robocopy.exe', [
      rutaPaquete, destino, '/E', '/R:0', '/W:0', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
    ], { maxBuffer: 1024 * 1024 * 16 });
  } catch (error) {
    // robocopy usa códigos 0..7 para éxito; sólo 8+ es falla real.
    const codigo = (error as { code?: number }).code ?? 0;
    if (codigo >= 8) {
      throw new Error(`No pude copiar TradingView fuera de WindowsApps (robocopy ${codigo}).`);
    }
  }

  if (!existsSync(exe)) {
    throw new Error('La copia local de TradingView quedó incompleta.');
  }
  writeFileSync(marcador, rutaPaquete, 'utf8');
  await permitirLecturaAislada(destino);
  return exe;
}
