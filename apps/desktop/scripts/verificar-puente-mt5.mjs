/**
 * El instalador empaqueta apps/mt5-bridge/dist/quantum-mt5-bridge.exe como
 * extraResources. Ese .exe se compila aparte con PyInstaller, asi que puede
 * quedar viejo respecto del .py sin que nada avise.
 *
 * Ya paso una vez: el .exe empaquetado era anterior al soporte de --path, y
 * argparse lo mataba con codigo 2 antes de abrir el puerto. La app reportaba
 * "el puente no pudo enlazarse" y el sintoma no apuntaba a la causa.
 *
 * Por eso el build falla si el binario falta o quedo atras del fuente.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const fuente = resolve(raiz, 'apps/mt5-bridge/quantum_mt5_bridge.py');
const binario = resolve(raiz, 'apps/mt5-bridge/dist/quantum-mt5-bridge.exe');
const huella = resolve(raiz, 'apps/mt5-bridge/dist/quantum-mt5-bridge.py.sha256');

const RECONSTRUIR = 'Reconstruilo con: apps\\mt5-bridge\\CONSTRUIR.cmd';

function sha256(ruta) {
  return createHash('sha256').update(readFileSync(ruta)).digest('hex');
}

export function verificarPuenteMt5() {
  let infoBinario;
  try {
    infoBinario = statSync(binario);
  } catch {
    throw new Error(
      `Falta el puente MT5 compilado.\n  Esperaba: ${binario}\n  ${RECONSTRUIR}`,
    );
  }

  // La huella se escribe al compilar y viaja en el repo. Comparar contenido
  // evita el falso positivo de un clon nuevo, donde git no conserva fechas.
  if (existsSync(huella)) {
    const esperado = readFileSync(huella, 'utf8').trim().toLowerCase();
    const actual = sha256(fuente);
    if (esperado !== actual) {
      throw new Error(
        'El puente MT5 compilado no coincide con el fuente (hash).\n' +
        `  ${fuente}\n    hash: ${actual}\n` +
        `  ${binario}\n    hash: ${esperado}\n` +
        `  ${RECONSTRUIR}`,
      );
    }
    return { binario, compilado: infoBinario.mtime };
  }

  const infoFuente = statSync(fuente);
  if (infoBinario.mtimeMs < infoFuente.mtimeMs) {
    throw new Error(
      'El puente MT5 compilado quedo atras del fuente.\n' +
      `  ${fuente}\n    modificado: ${infoFuente.mtime.toISOString()}\n` +
      `  ${binario}\n    compilado:  ${infoBinario.mtime.toISOString()}\n` +
      `  ${RECONSTRUIR}`,
    );
  }

  return { binario, compilado: infoBinario.mtime };
}
