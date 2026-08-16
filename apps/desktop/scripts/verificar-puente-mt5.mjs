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

import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const fuente = resolve(raiz, 'apps/mt5-bridge/quantum_mt5_bridge.py');
const binario = resolve(raiz, 'apps/mt5-bridge/dist/quantum-mt5-bridge.exe');

const RECONSTRUIR = 'Reconstruilo con: apps\\mt5-bridge\\CONSTRUIR.cmd';

export function verificarPuenteMt5() {
  let infoBinario;
  try {
    infoBinario = statSync(binario);
  } catch {
    throw new Error(
      `Falta el puente MT5 compilado.\n  Esperaba: ${binario}\n  ${RECONSTRUIR}`,
    );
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
