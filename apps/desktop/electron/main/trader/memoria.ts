import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const CATEGORIAS_MEMORIA = [
  'estrategia',
  'preferencia',
  'leccion',
  'diario',
  'perfil',
  'operacion',
  'regla',
  'estadistica',
] as const;
export type CategoriaMemoria = (typeof CATEGORIAS_MEMORIA)[number];

export interface EntradaMemoriaTrader {
  id: string;
  categoria: CategoriaMemoria;
  contenido: string;
  etiquetas: string[];
  datos?: Record<string, unknown>;
  creadaEn: string;
}

/** Estructura de una operación registrada en memoria. */
export interface OperacionMemoria {
  simbolo: string;
  lado: 'compra' | 'venta';
  tipo: string;
  cantidad: number;
  entrada: number;
  salida?: number;
  stopLoss?: number;
  takeProfit?: number;
  resultado?: number;
  resultadoR?: number;
  duracionMin?: number;
  emocion?: string;
  setup?: string;
  estrategia?: string;
  reglasVioladas?: string[];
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
    datos?: Record<string, unknown>,
  ): Promise<EntradaMemoriaTrader> {
    const entrada: EntradaMemoriaTrader = {
      id: randomUUID(),
      categoria,
      contenido: validarContenido(contenido),
      etiquetas: etiquetas
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 12),
      datos,
      creadaEn: new Date().toISOString(),
    };
    const entradas = await this.leer();
    entradas.push(entrada);
    await this.escribir(entradas.slice(-2_000));
    return entrada;
  }

  /** Registra una operación en la memoria con datos estructurados. */
  async registrarOperacion(op: OperacionMemoria): Promise<EntradaMemoriaTrader> {
    const resumen = [
      `${op.lado.toUpperCase()} ${op.cantidad} ${op.simbolo}`,
      `Entrada: ${op.entrada}`,
      op.salida ? `Salida: ${op.salida}` : null,
      op.stopLoss ? `SL: ${op.stopLoss}` : null,
      op.takeProfit ? `TP: ${op.takeProfit}` : null,
      op.resultadoR !== undefined ? `R: ${op.resultadoR}` : null,
      op.emocion ? `Emoción: ${op.emocion}` : null,
      op.setup ? `Setup: ${op.setup}` : null,
      op.reglasVioladas?.length ? `Reglas violadas: ${op.reglasVioladas.join(', ')}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    return this.guardar('operacion', resumen, [op.simbolo, op.lado, op.tipo], op as unknown as Record<string, unknown>);
  }

  /** Regla de trading del usuario. */
  async guardarRegla(regla: string, etiquetas: string[] = []): Promise<EntradaMemoriaTrader> {
    return this.guardar('regla', regla, etiquetas);
  }

  /** Perfil del trader. */
  async guardarPerfil(contenido: string, etiquetas: string[] = []): Promise<EntradaMemoriaTrader> {
    return this.guardar('perfil', contenido, etiquetas);
  }

  /** Estadística calculada. */
  async guardarEstadistica(
    contenido: string,
    datos: Record<string, unknown>,
    etiquetas: string[] = [],
  ): Promise<EntradaMemoriaTrader> {
    return this.guardar('estadistica', contenido, etiquetas, datos);
  }

  /** Busca entradas por categoría específica. */
  /** La última versión guardada de una estrategia, por nombre (sin mayúsculas). */
  async estrategia(nombre: string): Promise<EntradaMemoriaTrader | null> {
    const buscado = nombre.trim().toLowerCase();
    if (!buscado) return null;
    const entradas = await this.leer();
    for (let i = entradas.length - 1; i >= 0; i -= 1) {
      const entrada = entradas[i]!;
      const suyo = String(entrada.datos?.['nombre'] ?? '').trim().toLowerCase();
      if (entrada.categoria === 'estrategia' && suyo === buscado) return entrada;
    }
    return null;
  }

  async buscarPorCategoria(categoria: CategoriaMemoria, limite = 20): Promise<EntradaMemoriaTrader[]> {
    const entradas = await this.leer();
    return entradas
      .filter((e) => e.categoria === categoria)
      .sort((a, b) => b.creadaEn.localeCompare(a.creadaEn))
      .slice(0, Math.max(1, Math.min(limite, 100)));
  }

  /** Devuelve las últimas N operaciones registradas. */
  async ultimasOperaciones(limite = 10): Promise<EntradaMemoriaTrader[]> {
    return this.buscarPorCategoria('operacion', limite);
  }

  /** Devuelve las reglas activas del usuario. */
  async reglasActivas(): Promise<EntradaMemoriaTrader[]> {
    return this.buscarPorCategoria('regla', 50);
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
