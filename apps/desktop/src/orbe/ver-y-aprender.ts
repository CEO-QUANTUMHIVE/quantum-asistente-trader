/**
 * Un solo botón: "Ver y aprender" (Sergio, 21/12/2026).
 *
 * Antes había dos controles, Compartir pantalla y Modo Aprendizaje, y se podía
 * compartir sin aprender (el modelo no veía nada) o al revés. Ahora es uno:
 * al prenderlo se comparte la pantalla y el asistente la ve en cada mensaje
 * mientras le enseñás; apagado no se manda pantalla y la charla común no gasta
 * tokens de imagen.
 *
 * Se separa del componente para probarlo sin React ni Electron.
 */

export interface FuentePantalla {
  source_id: string;
  name: string;
}

export interface PuertosVerYAprender {
  elegirFuente: (id: string, nombre: string) => Promise<unknown>;
  /** Publica o corta la pista de pantalla en la sala. */
  pantalla: (activar: boolean) => Promise<void>;
  /** Le avisa al proceso principal que la visión está prendida. */
  vision: (activar: boolean) => Promise<unknown>;
  /** Le avisa al agente (RPC) que el modo enseñanza está prendido. */
  aprendizajeRemoto: (activar: boolean) => Promise<void>;
  /** Le avisa al proceso principal; devuelve si quedó prendido. */
  aprendizajeLocal: (activar: boolean) => Promise<{ aprendiendo: boolean }>;
}

/** Siempre la pantalla entera: elegir ventana era un paso más y fallaba. */
export function elegirPantalla(fuentes: FuentePantalla[]): FuentePantalla | null {
  return fuentes.find((f) => f.source_id.startsWith('screen:')) ?? fuentes[0] ?? null;
}

/** Prende o apaga todo junto. Si algo falla al prender, deja todo apagado. */
export async function cambiarVerYAprender(
  activar: boolean,
  fuentes: FuentePantalla[],
  p: PuertosVerYAprender,
): Promise<void> {
  if (!activar) {
    await apagar(p);
    return;
  }
  const pantalla = elegirPantalla(fuentes);
  if (!pantalla) throw new Error('Windows no devolvió ninguna pantalla para compartir.');
  try {
    await p.elegirFuente(pantalla.source_id, pantalla.name);
    await p.pantalla(true);
    await p.vision(true);
    await p.aprendizajeRemoto(true);
    const estado = await p.aprendizajeLocal(true);
    if (!estado.aprendiendo) throw new Error('No se pudo prender el modo Ver y aprender.');
  } catch (error) {
    await apagar(p);
    throw error;
  }
}

async function apagar(p: PuertosVerYAprender): Promise<void> {
  // Cada paso por separado: que falle uno no deja la pantalla compartida.
  for (const paso of [
    () => p.aprendizajeRemoto(false),
    () => p.aprendizajeLocal(false),
    () => p.pantalla(false),
    () => p.vision(false),
  ]) {
    try {
      await paso();
    } catch {
      // seguir apagando lo demás
    }
  }
}
