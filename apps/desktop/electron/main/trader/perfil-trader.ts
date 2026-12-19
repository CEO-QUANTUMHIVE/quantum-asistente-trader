/**
 * El perfil del trader de esta instalación.
 *
 * Sergio y su hermano usan la app cada uno en su PC, cada uno con su
 * estrategia. Todo lo de un trader cuelga de este nombre: la memoria local y
 * sus estrategias, la estrategia activa (y con ella los límites), la bitácora,
 * los eventos y la memoria del agente en la base (la identidad de LiveKit).
 *
 * Antes el nombre salía de dos lados distintos: lo local del `QH_USUARIO`
 * compilado (casi siempre "usuario", igual para todos) y la memoria del
 * agente del usuario de Windows. Ahora sale de un solo lugar, en este orden:
 * el perfil guardado, `QH_USUARIO`, el usuario de Windows.
 *
 * Cambiar de perfil se aplica al reiniciar la app, para que nada quede a
 * medias con un nombre y la mitad con otro. El modelo no puede cambiarlo: con
 * un perfil se cambian los límites, y el guardián no se apaga por esa vía.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const NOMBRE_VALIDO = /^[\p{L}\p{N} _.-]{2,40}$/u;

export interface DatosPerfil {
  nombre: string;
  creadoEn: string;
}

export class PerfilTrader {
  private readonly archivo: string;

  constructor(archivo: string) {
    this.archivo = archivo;
  }

  leer(): DatosPerfil | null {
    try {
      const datos = JSON.parse(readFileSync(this.archivo, 'utf8')) as Partial<DatosPerfil>;
      const nombre = typeof datos.nombre === 'string' ? datos.nombre.trim() : '';
      return NOMBRE_VALIDO.test(nombre) ? { nombre, creadoEn: String(datos.creadoEn ?? '') } : null;
    } catch {
      return null;
    }
  }

  /** Guarda el perfil. Se aplica al reiniciar la app. */
  guardar(nombre: string): DatosPerfil {
    const limpio = nombre.trim();
    if (!NOMBRE_VALIDO.test(limpio)) {
      throw new Error('El nombre del perfil va de 2 a 40 letras, números, espacios, puntos o guiones.');
    }
    const datos: DatosPerfil = { nombre: limpio, creadoEn: new Date().toISOString() };
    mkdirSync(dirname(this.archivo), { recursive: true });
    const temporal = `${this.archivo}.${process.pid}.tmp`;
    writeFileSync(temporal, JSON.stringify(datos, null, 2), 'utf8');
    renameSync(temporal, this.archivo);
    return datos;
  }
}

/** El nombre del trader con que se guarda todo, en el orden de arriba. */
export function nombreDelTrader(
  perfil: DatosPerfil | null,
  env: Record<string, string | undefined>,
  usuarioWindows: () => string,
): string {
  return perfil?.nombre || env['QH_USUARIO']?.trim() || usuarioWindows().trim() || 'usuario';
}

/**
 * Copia (no mueve) lo guardado con el nombre anterior al nombre nuevo, si el
 * nuevo todavía no tiene nada. Así nadie pierde su memoria, bitácora ni
 * estrategias por el cambio de cómo se elige el nombre. `seguro` es la misma
 * función que arma el nombre de archivo en cada almacén.
 */
export function copiarDatosDelNombreAnterior(
  carpetas: string[],
  anterior: string,
  nuevo: string,
  seguro: (nombre: string) => string,
): string[] {
  const de = seguro(anterior);
  const a = seguro(nuevo);
  if (de === a) return [];
  const copiados: string[] = [];
  for (const carpeta of carpetas) {
    let entradas: string[];
    try {
      entradas = readdirSync(carpeta);
    } catch {
      continue;
    }
    for (const entrada of entradas) {
      const resto = entrada.startsWith(`${de}.`) ? entrada.slice(de.length) : null;
      if (resto === null) continue;
      const destino = join(carpeta, `${a}${resto}`);
      if (existsSync(destino)) continue;
      copyFileSync(join(carpeta, entrada), destino);
      copiados.push(destino);
    }
  }
  return copiados;
}
