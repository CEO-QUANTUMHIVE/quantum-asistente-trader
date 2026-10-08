import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Lo mínimo de `safeStorage` que usamos, declarado aparte para poder probar la
 * clase sin Electron: en producción lo inyecta `main/index.ts`.
 *
 * `safeStorage` en Windows cifra con DPAPI: la clave queda ligada al usuario
 * de Windows de esta máquina. No es una contraseña que se pueda copiar a otro
 * equipo ni leerla desde el disco en claro, que es exactamente lo que buscamos
 * porque MetaTrader 5 guarda la suya cifrada y no nos deja leerla.
 */
export type AlmacenCifrado = {
  isEncryptionAvailable(): boolean;
  encryptString(texto: string): Buffer;
  decryptString(datos: Buffer): string;
};

/**
 * Guarda la Clave API del servidor MCP de MetaTrader 5 para que el usuario la
 * ingrese UNA sola vez.
 *
 * Si el sistema no puede cifrar (`isEncryptionAvailable` false), **no guarda
 * nada**: preferimos que el usuario repita el pareo antes que dejar una clave
 * de operaciones en texto plano sobre el disco.
 */
export class ClaveMt5 {
  constructor(
    private readonly ruta: string,
    private readonly almacen: AlmacenCifrado,
  ) {}

  /** true si hay una clave guardada y el sistema puede descifrarla. */
  estaGuardada(): boolean {
    return this.leer() !== null;
  }

  /** Devuelve la clave, o null si no hay, si no se puede descifrar o si MT5 no la tiene. */
  leer(): string | null {
    if (!this.almacen.isEncryptionAvailable()) return null;
    if (!existsSync(this.ruta)) return null;
    try {
      const texto = this.almacen.decryptString(readFileSync(this.ruta)).trim();
      return texto ? texto : null;
    } catch {
      // Archivo de otro usuario o cifrado con otra clave: se ignora y el
      // usuario vuelve a parear. No puede quedarse tirando en cada arranque.
      return null;
    }
  }

  /** Guarda la clave. Devuelve false si el sistema no puede cifrarla. */
  guardar(clave: string): boolean {
    const limpia = clave.trim();
    if (!limpia) return false;
    if (!this.almacen.isEncryptionAvailable()) return false;
    mkdirSync(dirname(this.ruta), { recursive: true });
    writeFileSync(this.ruta, this.almacen.encryptString(limpia));
    return true;
  }

  /** Borra la clave (al desparear o si MT5 la rotó y dejó de servir). */
  borrar(): void {
    if (existsSync(this.ruta)) rmSync(this.ruta, { force: true });
  }
}
