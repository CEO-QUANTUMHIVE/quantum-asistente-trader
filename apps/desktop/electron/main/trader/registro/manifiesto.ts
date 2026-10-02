export type ToolGroup = 'core' | 'charting' | 'workspace' | 'pine' | 'replay' | 'memory' | 'orders';
export type ToolSensitivity = 'low' | 'high';

export interface ToolManifest {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  group: ToolGroup;
  sensitivity: ToolSensitivity;
  timeout: number;
  needsVerification: boolean;
}

import { HERRAMIENTAS_LIVE } from '../../herramientas-definicion.js';

const VERIFICACION_OBLIGATORIA = new Set([
  'trader_eliminar_indicador', 'trader_eliminar_dibujo', 'trader_eliminar_todos_dibujos',
  'trader_crear_alerta', 'trader_eliminar_alertas', 'trader_pine_establecer',
  'trader_enfocar_panel', 'trader_simbolo_panel', 'trader_watchlist_agregar', 'trader_watchlist_quitar',
  'trader_replay_iniciar', 'trader_replay_avanzar', 'trader_replay_autoplay', 'trader_replay_detener',
]);

function grupoDe(nombre: string): ToolGroup {
  if (!nombre.startsWith('trader_')) return 'core';
  if (nombre.startsWith('trader_pine_')) return 'pine';
  if (nombre.startsWith('trader_replay_') || nombre.startsWith('trader_strategy_')) return 'replay';
  if (nombre.includes('panel') || nombre.includes('pestana') || nombre.includes('layout') || nombre.includes('watchlist')) return 'workspace';
  if (nombre.includes('memoria') || nombre.includes('recordar') || nombre.includes('estrategia') || nombre.includes('conocimiento') || nombre.includes('habilidad')) return 'memory';
  if (nombre.includes('orden')) return 'orders';
  return 'charting';
}

export const MANIFIESTO_HERRAMIENTAS: ToolManifest[] = HERRAMIENTAS_LIVE[0].functionDeclarations.map(decl => {
  return {
    name: decl.name,
    description: decl.description,
    schema: decl.parameters || {},
    group: grupoDe(decl.name),
    sensitivity: (decl.name.includes('orden') || decl.name.includes('hacer_click') || VERIFICACION_OBLIGATORIA.has(decl.name)) ? 'high' : 'low',
    timeout: 10000,
    needsVerification: VERIFICACION_OBLIGATORIA.has(decl.name),
  };
});

export function obtenerHerramientasPorGrupo(grupo: ToolGroup | 'trader') {
  const permitidas = MANIFIESTO_HERRAMIENTAS.filter((t) =>
    t.group === 'core' || grupo === 'trader' || t.group === grupo,
  );
  return [{
    functionDeclarations: permitidas.map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.schema,
    }))
  }];
}
