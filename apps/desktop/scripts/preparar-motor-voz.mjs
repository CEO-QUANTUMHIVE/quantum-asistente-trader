/**
 * Arma `motor-empaquetado/`, lo que el instalador lleva del motor de voz.
 *
 * El instalador no lleva Python congelado: lleva el código, el `uv.lock` y
 * `uv.exe`. La app, la primera vez que abre, hace `uv sync` y baja Python y
 * las librerías exactas del lock. Congelar livekit + onnxruntime + av con
 * PyInstaller es la parte que se rompe; `uv` instala lo mismo que corre acá.
 *
 * El `.env` viaja adentro, con las claves: cada PC corre su propio agente y
 * lo necesita. Por eso este instalador es sólo para gente de confianza.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = resolve(fileURLToPath(new URL('..', import.meta.url)));
const motor = resolve(raiz, '../motor-voz');
export const DESTINO = resolve(raiz, 'motor-empaquetado');

// Lo que no viaja: claves que el motor no usa y rutas que sólo existen en
// la PC donde se compila (la app pone AGENTE_PROMPT_ARCHIVO al lanzarlo).
const NO_VIAJA = /^(DASHSCOPE_[A-Z_]*|AGENTE_PROMPT_ARCHIVO|PRODUCTOS_ARCHIVO)=/;

function ubicarUv() {
  const salida = execFileSync('where', ['uv'], { encoding: 'utf8' });
  const ruta = salida.split(/\r?\n/).map((l) => l.trim()).find((l) => l.toLowerCase().endsWith('.exe'));
  if (!ruta) throw new Error('No encontré uv.exe en el PATH: hace falta para empaquetar el motor de voz.');
  return ruta;
}

export function prepararMotorVoz() {
  const env = resolve(motor, '.env');
  if (!existsSync(env)) {
    throw new Error(
      `Falta ${env}. Sin él el instalador saldría con un agente que no arranca.`,
    );
  }
  rmSync(DESTINO, { recursive: true, force: true });
  const destinoMotor = resolve(DESTINO, 'motor-voz');
  mkdirSync(destinoMotor, { recursive: true });

  for (const archivo of ['pyproject.toml', 'uv.lock', 'quantum-trader-prompt.md']) {
    cpSync(resolve(motor, archivo), resolve(destinoMotor, archivo));
  }
  cpSync(resolve(motor, 'src'), resolve(destinoMotor, 'src'), {
    recursive: true,
    filter: (origen) => basename(origen) !== '__pycache__',
  });

  const lineas = readFileSync(env, 'utf8').split(/\r?\n/);
  const quedan = lineas.filter((l) => !NO_VIAJA.test(l));
  writeFileSync(resolve(destinoMotor, '.env'), quedan.join('\n'), 'utf8');

  const uv = ubicarUv();
  mkdirSync(resolve(DESTINO, 'uv'), { recursive: true });
  cpSync(uv, resolve(DESTINO, 'uv', 'uv.exe'));
  const version = execFileSync(uv, ['--version'], { encoding: 'utf8' }).trim();

  return { destino: DESTINO, uv: version, quitadas: lineas.length - quedan.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = prepararMotorVoz();
  console.log(`Motor de voz empaquetado en ${r.destino} (${r.uv}, ${r.quitadas} variables fuera).`);
}
