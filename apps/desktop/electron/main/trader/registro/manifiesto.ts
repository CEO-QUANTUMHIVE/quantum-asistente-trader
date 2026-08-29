export type ToolGroup = 'core' | 'trader';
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

export const MANIFIESTO_HERRAMIENTAS: ToolManifest[] = HERRAMIENTAS_LIVE[0].functionDeclarations.map(decl => {
  const isTrader = decl.name.startsWith('trader_');
  return {
    name: decl.name,
    description: decl.description,
    schema: decl.parameters || {},
    group: isTrader ? 'trader' : 'core',
    sensitivity: (decl.name.includes('orden') || decl.name.includes('hacer_click')) ? 'high' : 'low',
    timeout: 10000,
    needsVerification: (decl.name.includes('orden') || decl.name.includes('hacer_click')),
  };
});

export function obtenerHerramientasPorGrupo(grupo: ToolGroup) {
  const permitidas = MANIFIESTO_HERRAMIENTAS.filter(t => t.group === grupo || t.group === 'core');
  return [{
    functionDeclarations: permitidas.map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.schema,
    }))
  }];
}
