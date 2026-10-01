import { describe, expect, it } from 'vitest';
import {
  MARGEN_ORBE,
  expandirDesde,
  leerPosicion,
  limitarAlArea,
  posicionPorDefecto,
  restaurarPosicion,
  serializarPosicion,
} from '../electron/main/orbe-posicion.js';

const area = { x: 0, y: 0, width: 1920, height: 1080 };
const colapsado = { width: 180, height: 180 };
const expandido = { width: 420, height: 640 };

describe('posición del orbe', () => {
  it('nace en la esquina inferior derecha del área de trabajo, con su margen', () => {
    expect(posicionPorDefecto(area, colapsado)).toEqual({
      x: 1920 - 180 - MARGEN_ORBE,
      y: 1080 - 180 - MARGEN_ORBE,
    });
  });

  it('al expandir mantiene la esquina del orbe y crece hacia arriba y la izquierda', () => {
    const casa = { x: 500, y: 500, ...colapsado };
    expect(expandirDesde(casa, expandido, area)).toEqual({
      x: 500 + 180 - 420,
      y: 500 + 180 - 640,
      width: 420,
      height: 640,
    });
  });

  it('al expandir nunca se sale del área de trabajo', () => {
    const casa = { x: 50, y: 30, ...colapsado };
    const rectangulo = expandirDesde(casa, expandido, area);
    expect(rectangulo.x).toBeGreaterThanOrEqual(area.x);
    expect(rectangulo.y).toBeGreaterThanOrEqual(area.y);
    expect(rectangulo.x + rectangulo.width).toBeLessThanOrEqual(area.x + area.width);
    expect(rectangulo.y + rectangulo.height).toBeLessThanOrEqual(area.y + area.height);
  });

  it('la posición por defecto expande exactamente como la esquina fija vieja', () => {
    // Equivalencia con el anclaje anterior a la esquina inferior derecha.
    const casa = { ...posicionPorDefecto(area, colapsado), ...colapsado };
    const abierto = expandirDesde(casa, expandido, area);
    expect(abierto.x).toBe(1920 - 420 - MARGEN_ORBE);
    expect(abierto.y).toBe(1080 - 640 - MARGEN_ORBE);
  });

  it('restaura una posición guardada que sigue entera en pantalla', () => {
    expect(restaurarPosicion({ x: 40, y: 60 }, [area], colapsado)).toEqual({
      x: 40,
      y: 60,
      ...colapsado,
    });
  });

  it('también restaura si la posición guardada cae en otro monitor conectado', () => {
    const segunda = { x: 1920, y: 0, width: 2560, height: 1440 };
    expect(restaurarPosicion({ x: 2000, y: 100 }, [area, segunda], colapsado)).toEqual({
      x: 2000,
      y: 100,
      ...colapsado,
    });
  });

  it('descarta posiciones de monitores que ya no existen o datos rotos', () => {
    expect(restaurarPosicion({ x: 5000, y: 900 }, [area], colapsado)).toBeNull();
    expect(restaurarPosicion({ x: -400, y: 10 }, [area], colapsado)).toBeNull();
    expect(restaurarPosicion({ x: 'no', y: 1 }, [area], colapsado)).toBeNull();
    expect(restaurarPosicion(null, [area], colapsado)).toBeNull();
  });

  it('lee y serializa la posición guardada sin reventar con basura', () => {
    expect(leerPosicion(serializarPosicion({ x: 12, y: 34 }))).toEqual({ x: 12, y: 34 });
    expect(leerPosicion('{corrupto')).toBeNull();
    expect(leerPosicion('{"x":null,"y":2}')).toBeNull();
    expect(leerPosicion(null)).toBeNull();
  });

  it('limita al área cualquier rectángulo que se desborde al arrastrarlo', () => {
    expect(limitarAlArea({ x: -500, y: 2000, ...colapsado }, area)).toEqual({
      x: 0,
      y: 1080 - 180,
      ...colapsado,
    });
    expect(limitarAlArea({ x: 1900, y: 5, ...colapsado }, area)).toEqual({
      x: 1920 - 180,
      y: 5,
      ...colapsado,
    });
  });
});
