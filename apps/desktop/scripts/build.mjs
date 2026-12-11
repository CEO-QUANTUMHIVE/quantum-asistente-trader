/**
 * Compilación de producción sin cargar el archivo de configuración mediante
 * esbuild. En entornos restringidos, el cargador de configuración de Vite
 * recorre directorios padre de Windows y puede chocar con carpetas protegidas.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { externalizeDepsPlugin } from 'electron-vite';
import { build } from 'vite';
import { loadEnv } from 'vite';
import { verificarPuenteMt5 } from './verificar-puente-mt5.mjs';
import { verificarHerramientasMotorVoz } from './verificar-herramientas-motor-voz.mjs';
import { prepararMotorVoz } from './preparar-motor-voz.mjs';

// Antes que nada: el instalador no puede salir con un puente MT5 desactualizado.
const puente = verificarPuenteMt5();
console.log(`Puente MT5 al dia (compilado ${puente.compilado.toISOString()}).`);

const herramientas = verificarHerramientasMotorVoz();
console.log(`Herramientas motor de voz <-> escritorio sincronizadas (${herramientas.total}).`);

// El motor viaja adentro del instalador: cada PC corre su propio agente.
const motorVoz = prepararMotorVoz();
console.log(`Motor de voz listo para empaquetar (${motorVoz.uv}).`);

const raiz = resolve(fileURLToPath(new URL('..', import.meta.url)));
const salida = resolve(raiz, 'out');
const env = loadEnv(process.env.NODE_ENV ?? 'production', resolve(raiz, '../..'), '');
const configuracionRemota = {
  __QH_MOTOR_URL__: JSON.stringify(env.QH_MOTOR_URL ?? ''),
  __QH_CLAVE_PRODUCTO__: JSON.stringify(env.QH_CLAVE_PRODUCTO ?? ''),
  __QH_USUARIO__: JSON.stringify(env.QH_USUARIO ?? 'usuario'),
  __QH_TRADER_MCP_URL__: JSON.stringify(env.QH_TRADER_MCP_URL ?? ''),
  __QH_TRADING_MODE__: JSON.stringify(env.QH_TRADING_MODE ?? 'paper'),
};

async function compilarNode(nombre, entrada, plugins, externos = undefined, define = undefined) {
  await build({
    configFile: false,
    root: raiz,
    plugins,
    define,
    build: {
      ssr: resolve(raiz, entrada),
      outDir: resolve(salida, nombre),
      emptyOutDir: true,
      target: 'node20',
      minify: false,
      sourcemap: false,
      rollupOptions: {
        external: externos,
        output: {
          format: 'cjs',
          entryFileNames: 'index.js',
        },
      },
    },
  });
}

await compilarNode('main', 'electron/main/index.ts', [externalizeDepsPlugin()], undefined, configuracionRemota);
await compilarNode('preload', 'electron/preload/index.ts', [], ['electron']);

await build({
  configFile: false,
  root: resolve(raiz, 'src'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(salida, 'renderer'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        orbe: resolve(raiz, 'src/orbe.html'),
        centro: resolve(raiz, 'src/centro.html'),
      },
    },
  },
});
