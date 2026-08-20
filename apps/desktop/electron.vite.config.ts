import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin, loadEnv } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, resolve(__dirname, '../..'), '');
  const configuracionRemota = {
    __QH_MOTOR_URL__: JSON.stringify(env.QH_MOTOR_URL ?? ''),
    __QH_CLAVE_PRODUCTO__: JSON.stringify(env.QH_CLAVE_PRODUCTO ?? ''),
    __QH_USUARIO__: JSON.stringify(env.QH_USUARIO ?? 'usuario'),
    __QH_TRADER_MCP_URL__: JSON.stringify(env.QH_TRADER_MCP_URL ?? ''),
    __QH_TRADING_MODE__: JSON.stringify(env.QH_TRADING_MODE ?? 'paper'),
  };

  return {
  main: {
    plugins: [externalizeDepsPlugin()],
    define: configuracionRemota,
    build: {
      lib: { entry: resolve(__dirname, 'electron/main/index.ts') },
    },
  },
  preload: {
    // El preload se empaqueta completo. En el sandbox solo se deja Electron
    // como dependencia externa.
    build: {
      lib: { entry: resolve(__dirname, 'electron/preload/index.ts') },
      rollupOptions: { external: ['electron'] },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          orbe: resolve(__dirname, 'src/orbe.html'),
          centro: resolve(__dirname, 'src/centro.html'),
        },
      },
    },
  },
  };
});
