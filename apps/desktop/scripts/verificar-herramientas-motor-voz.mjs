/**
 * El modelo (via Bedrock/LiveKit) solo puede pedir las herramientas que
 * apps/motor-voz declara con @llm.function_tool en herramientas_escritorio.py.
 * Electron solo puede ejecutar las que herramientas.ts reconoce en su
 * switch. Si un lado se actualiza y el otro no, la falla es silenciosa: el
 * modelo pide una herramienta que Electron no tiene ("herramienta
 * desconocida"), o Electron implementa una que el modelo nunca va a pedir.
 *
 * Nada avisaba esto hasta ahora (Bloque 1, item 5 del plan). Este chequeo
 * ya encontro un desync real la primera vez que corrio: trader_estado_mt5
 * estaba implementado en herramientas.ts pero nunca declarado del lado
 * Python -- el modelo jamas podia pedirlo.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const RUTA_PYTHON = resolve(raiz, 'apps/motor-voz/src/motor_de_voz/herramientas_escritorio.py');
const RUTA_BOTS = resolve(raiz, 'apps/motor-voz/src/motor_de_voz/bots/herramientas.py');
// La fábrica también pide a la app por _rpc (trader_exportar_velas, trader_mt5).
const RUTA_FABRICA = resolve(raiz, 'apps/motor-voz/src/motor_de_voz/fabrica/herramientas.py');
// Lo que hay en el gráfico (dibujos, velas para fractales y Fibonacci).
const RUTA_VISTA = resolve(raiz, 'apps/motor-voz/src/motor_de_voz/vista_grafico.py');
const RUTA_TS = resolve(raiz, 'apps/desktop/electron/main/herramientas.ts');
const RUTA_DIAGNOSTICO = resolve(
  fileURLToPath(new URL('..', import.meta.url)),
  'out/diagnostico/herramientas-trader.generated.json',
);

function herramientasDeclaradasEnPython(texto) {
  // Cada herramienta es un @llm.function_tool(...) seguido, mas abajo, por
  // "async def <nombre>(". No hace falta encontrar el parentesis que cierra
  // el decorador (las descripciones traen parentesis propios, ej. "(ej.
  // 'Bollinger Bands')"): alcanza con el primer "async def" que aparece
  // despues, porque nunca hay otro decorador de por medio.
  const patron = /@llm\.function_tool\([\s\S]*?\basync def (\w+)/g;
  const nombres = new Set();
  let coincidencia;
  while ((coincidencia = patron.exec(texto))) nombres.add(coincidencia[1]);
  return nombres;
}

function herramientasImplementadasEnTs(texto) {
  const inicio = texto.indexOf('switch (llamada.name)');
  if (inicio === -1) {
    throw new Error(`No encontre "switch (llamada.name)" en ${RUTA_TS}`);
  }
  const patron = /case '([a-z0-9_]+)':/g;
  const nombres = new Set();
  let coincidencia;
  while ((coincidencia = patron.exec(texto.slice(inicio)))) nombres.add(coincidencia[1]);
  return nombres;
}

/** Las de bots arman el pedido en Python: lo que cruza a Electron es el nombre del _rpc. */
function herramientasPedidasPorBots(texto) {
  return [...texto.matchAll(/_rpc\(\s*participante,\s*destino,\s*"(\w+)"/g)].map((m) => m[1]);
}

export function verificarHerramientasMotorVoz() {
  const python = herramientasDeclaradasEnPython(readFileSync(RUTA_PYTHON, 'utf8'));
  for (const ruta of [RUTA_BOTS, RUTA_FABRICA, RUTA_VISTA]) {
    for (const nombre of herramientasPedidasPorBots(readFileSync(ruta, 'utf8'))) python.add(nombre);
  }
  const ts = herramientasImplementadasEnTs(readFileSync(RUTA_TS, 'utf8'));

  const soloEnPython = [...python].filter((n) => !ts.has(n)).sort();
  const soloEnTs = [...ts].filter((n) => !python.has(n)).sort();

  mkdirSync(resolve(RUTA_DIAGNOSTICO, '..'), { recursive: true });
  writeFileSync(
    RUTA_DIAGNOSTICO,
    JSON.stringify(
      {
        generado: new Date().toISOString(),
        declaradas_en_python: [...python].sort(),
        implementadas_en_ts: [...ts].sort(),
        solo_en_python: soloEnPython,
        solo_en_ts: soloEnTs,
      },
      null,
      2,
    ),
  );

  if (soloEnPython.length === 0 && soloEnTs.length === 0) {
    return { total: python.size, diagnostico: RUTA_DIAGNOSTICO };
  }

  const lineas = ['Desincronizacion entre el motor de voz y el escritorio:'];
  if (soloEnPython.length > 0) {
    lineas.push(
      `  Declaradas en herramientas_escritorio.py pero SIN implementar en herramientas.ts:`,
      ...soloEnPython.map((n) => `    - ${n}`),
      '  El modelo va a pedirlas y Electron va a responder "herramienta desconocida".',
    );
  }
  if (soloEnTs.length > 0) {
    lineas.push(
      `  Implementadas en herramientas.ts pero SIN declarar en herramientas_escritorio.py:`,
      ...soloEnTs.map((n) => `    - ${n}`),
      '  El modelo nunca va a poder pedirlas via el motor de voz.',
    );
  }
  lineas.push(`  Detalle: ${RUTA_DIAGNOSTICO}`);
  throw new Error(lineas.join('\n'));
}
