import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const CATEGORIAS_MEMORIA = ['estrategia', 'preferencia', 'leccion', 'diario'] as const;
export type CategoriaMemoria = (typeof CATEGORIAS_MEMORIA)[number];

export interface EntradaMemoriaTrader {
  id: string;
  categoria: CategoriaMemoria;
  contenido: string;
  etiquetas: string[];
  creadaEn: string;
}

export function nombreSeguro(usuario: string): string {
  const limpio = usuario.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return limpio.slice(0, 80) || 'usuario';
}

function validarContenido(contenido: string): string {
  const limpio = contenido.trim();
  if (!limpio) throw new Error('La memoria no puede estar vacia.');
  if (limpio.length > 4_000) throw new Error('La memoria es demasiado larga.');
  if (/\b(password|contrasena|contraseña|api[_ -]?key|secret|token|clave privada)\b/i.test(limpio)) {
    throw new Error('No se guardan contrasenas, tokens ni secretos en la memoria Trader.');
  }
  return limpio;
}

export class MemoriaTrader {
  private readonly archivo: string;

  constructor(
    directorio: string,
    usuario: string,
  ) {
    this.archivo = join(directorio, `${nombreSeguro(usuario)}.json`);
  }

  private async leer(): Promise<EntradaMemoriaTrader[]> {
    try {
      const datos = JSON.parse(await readFile(this.archivo, 'utf8')) as unknown;
      return Array.isArray(datos) ? (datos as EntradaMemoriaTrader[]) : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private async escribir(entradas: EntradaMemoriaTrader[]): Promise<void> {
    await mkdir(dirname(this.archivo), { recursive: true });
    const temporal = `${this.archivo}.${process.pid}.tmp`;
    await writeFile(temporal, JSON.stringify(entradas, null, 2), 'utf8');
    await rename(temporal, this.archivo);
  }

  async guardar(
    categoria: CategoriaMemoria,
    contenido: string,
    etiquetas: string[] = [],
  ): Promise<EntradaMemoriaTrader> {
    const entrada: EntradaMemoriaTrader = {
      id: randomUUID(),
      categoria,
      contenido: validarContenido(contenido),
      etiquetas: etiquetas
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 12),
      creadaEn: new Date().toISOString(),
    };
    const entradas = await this.leer();
    entradas.push(entrada);
    await this.escribir(entradas.slice(-2_000));
    return entrada;
  }

  async buscar(consulta = '', limite = 12): Promise<EntradaMemoriaTrader[]> {
    const entradas = await this.leer();
    const palabras = consulta.toLowerCase().split(/\s+/).filter(Boolean);
    const puntuadas = entradas.map((entrada) => {
      const texto = `${entrada.categoria} ${entrada.contenido} ${entrada.etiquetas.join(' ')}`.toLowerCase();
      return { entrada, puntos: palabras.reduce((n, p) => n + (texto.includes(p) ? 1 : 0), 0) };
    });
    return puntuadas
      .filter((x) => palabras.length === 0 || x.puntos > 0)
      .sort((a, b) => b.puntos - a.puntos || b.entrada.creadaEn.localeCompare(a.entrada.creadaEn))
      .slice(0, Math.max(1, Math.min(limite, 50)))
      .map((x) => x.entrada);
  }
}
