/**
 * Geometría de la posición del orbe: pura, sin Electron ni filesystem.
 *
 * El orbe se puede arrastrar por la pantalla y esa posición se guarda en
 * disco para volver a aparecer donde quedó. De este lado sólo viven las
 * cuentas: dónde nace, cómo crece al expandirse y qué hacer con una posición
 * guardada que ya no corresponde a ninguna pantalla conectada.
 */

export type Rectangulo = { x: number; y: number; width: number; height: number };
export type Area = { x: number; y: number; width: number; height: number };
export type Tamano = { width: number; height: number };
export type Punto = { x: number; y: number };

export const MARGEN_ORBE = 24;

/** Esquina inferior derecha del área de trabajo, separada por el margen. */
export function posicionPorDefecto(area: Area, tamano: Tamano): Punto {
  return {
    x: area.x + area.width - tamano.width - MARGEN_ORBE,
    y: area.y + area.height - tamano.height - MARGEN_ORBE,
  };
}

/** Deja el rectángulo entero dentro del área, desplazándolo si hace falta. */
export function limitarAlArea(rectangulo: Rectangulo, area: Area): Rectangulo {
  const maxX = area.x + area.width - rectangulo.width;
  const maxY = area.y + area.height - rectangulo.height;
  return {
    ...rectangulo,
    x: Math.min(Math.max(rectangulo.x, area.x), Math.max(maxX, area.x)),
    y: Math.min(Math.max(rectangulo.y, area.y), Math.max(maxY, area.y)),
  };
}

/**
 * Al expandir, la esquina inferior derecha del orbe colapsado queda clavada:
 * la ventana crece hacia arriba y la izquierda, y si no entra, se desplaza
 * hasta quedar entera en el área de trabajo.
 */
export function expandirDesde(casa: Rectangulo, tamano: Tamano, area: Area): Rectangulo {
  const candidato: Rectangulo = {
    x: casa.x + casa.width - tamano.width,
    y: casa.y + casa.height - tamano.height,
    ...tamano,
  };
  return limitarAlArea(candidato, area);
}

/** El rectángulo de la posición dada con el tamaño dado. */
export function rectanguloEn(posicion: Punto, tamano: Tamano): Rectangulo {
  return { ...posicion, ...tamano };
}

/** El orbe cabe entero en alguna de las áreas dadas. */
export function restaurarPosicion(
  guardada: unknown,
  areas: Area[],
  tamano: Tamano,
): Rectangulo | null {
  if (typeof guardada !== 'object' || guardada === null) return null;
  const { x, y } = guardada as Record<string, unknown>;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const rectangulo = rectanguloEn({ x, y }, tamano);
  const enPantalla = areas.some(
    (area) =>
      rectangulo.x >= area.x &&
      rectangulo.y >= area.y &&
      rectangulo.x + rectangulo.width <= area.x + area.width &&
      rectangulo.y + rectangulo.height <= area.y + area.height,
  );
  return enPantalla ? rectangulo : null;
}

/** Lee lo guardado en disco. Cualquier basura devuelve null, sin reventar. */
export function leerPosicion(guardada: string | null | undefined): Punto | null {
  if (!guardada) return null;
  try {
    const datos = JSON.parse(guardada) as Record<string, unknown>;
    const { x, y } = datos ?? {};
    if (typeof x !== 'number' || typeof y !== 'number') return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  } catch {
    return null;
  }
}

export function serializarPosicion(posicion: Punto): string {
  return JSON.stringify({ x: Math.round(posicion.x), y: Math.round(posicion.y) });
}
