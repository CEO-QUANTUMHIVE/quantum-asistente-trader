import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const raiz = resolve(import.meta.dirname, '..');
const instalado = resolve(raiz, '.packager/node_modules/electron-builder/package.json');

if (existsSync(instalado)) {
  console.log('electron-builder local ya esta disponible.');
  process.exit(0);
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const resultado = spawnSync(
  npm,
  [
    'install',
    '--prefix',
    '.packager',
    '--cache',
    '.npm-cache',
    '--no-package-lock',
    '--no-save',
    'electron-builder@26.15.3',
  ],
  { cwd: raiz, stdio: 'inherit', shell: process.platform === 'win32' },
);

if (resultado.error) throw resultado.error;
process.exit(resultado.status ?? 1);
