import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaveMt5, type AlmacenCifrado } from '../electron/main/trader/clave-mt5.js';

/** Un safeStorage de mentira: suficiente para probar el flujo sin Windows.
 *  Da vuelta el texto para que el test de "no queda en claro" tenga sentido:
 *  si no transformara nada, el archivo obviamente contendría la clave. */
const almacenFalso: AlmacenCifrado = {
  isEncryptionAvailable: () => true,
  encryptString: (texto) => Buffer.from(`ENC(${[...texto].reverse().join('')})`, 'utf8'),
  decryptString: (datos) => {
    const bruto = datos.toString('utf8');
    if (!bruto.startsWith('ENC(')) throw new Error('corrupto');
    return [...bruto.slice(4, -1)].reverse().join('');
  },
};

describe('ClaveMt5', () => {
  let carpeta: string;
  let ruta: string;

  beforeEach(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'clave-mt5-'));
    ruta = join(carpeta, 'sub', 'clave.bin');
  });

  afterEach(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  it('guarda, lee y borra la clave', () => {
    const clave = new ClaveMt5(ruta, almacenFalso);
    expect(clave.estaGuardada()).toBe(false);
    expect(clave.leer()).toBeNull();

    expect(clave.guardar('  abc-123  ')).toBe(true);
    expect(clave.estaGuardada()).toBe(true);
    // Guardado queda recortado: un copy/paste con espacios al costado es lo usual.
    expect(clave.leer()).toBe('abc-123');

    clave.borrar();
    expect(clave.estaGuardada()).toBe(false);
    expect(existsSync(ruta)).toBe(false);
  });

  it('no escribe nada si el sistema no puede cifrar', () => {
    const clave = new ClaveMt5(ruta, { ...almacenFalso, isEncryptionAvailable: () => false });
    expect(clave.guardar('abc')).toBe(false);
    expect(existsSync(ruta)).toBe(false);
    expect(clave.leer()).toBeNull();
  });

  it('no guarda una clave vacía', () => {
    const clave = new ClaveMt5(ruta, almacenFalso);
    expect(clave.guardar('   ')).toBe(false);
    expect(existsSync(ruta)).toBe(false);
  });

  it('ignora un archivo que no se puede descifrar en vez de romper el arranque', () => {
    const clave = new ClaveMt5(ruta, almacenFalso);
    clave.guardar('abc');
    writeFileSync(ruta, Buffer.from('basura-que-no-es-ENC', 'utf8'));
    expect(clave.leer()).toBeNull();
    // Y se puede volver a parear encima sin problema.
    expect(clave.guardar('nueva')).toBe(true);
    expect(clave.leer()).toBe('nueva');
  });

  it('no deja la clave en texto plano sobre el disco', () => {
    const clave = new ClaveMt5(ruta, almacenFalso);
    clave.guardar('super-secreta');
    expect(readFileSync(ruta, 'utf8')).not.toContain('super-secreta');
    expect(clave.leer()).toBe('super-secreta');
  });

  it('no descifra con otro almacen', () => {
    const clave = new ClaveMt5(ruta, almacenFalso);
    clave.guardar('abc');
    const ajeno = new ClaveMt5(ruta, {
      isEncryptionAvailable: () => true,
      encryptString: vi.fn(),
      decryptString: () => {
        throw new Error('clave de otro usuario');
      },
    });
    expect(ajeno.leer()).toBeNull();
  });
});
