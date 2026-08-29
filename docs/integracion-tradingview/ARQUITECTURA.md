# Arquitectura de Integración TradingView (ARCH-0)

## 1. Diseño del Cliente CDP Desacoplado
El archivo monolítico actual `tradingview-desktop.ts` será refactorizado en un módulo `cdp/` y un módulo `capacidades/`.
- **`cdp/cliente.ts`**: Encargado de la conexión websocket, el aislamiento de mundos (isolated worlds) y el inyector de comandos crudos. **Debe integrar el hack de MSIX** descubierto en el upstream para entornos Windows.
- **`cdp/evaluacion.ts`**: Utilidades para inyectar scripts y manejar retornos/timeouts.
- **Interfaces Comunes**: 
  - Todo payload enviado al CDP debe estar tipado. 
  - Los errores deben estandarizarse en la interfaz `QTError { code, message, recoverability }`.

## 2. Estrategia de Registro Canónico
Para evitar mantener catálogos duplicados en TypeScript y Python:
- Se creará `registro/manifiesto.ts` exportando la lista definitiva de herramientas: `nombre`, `esquema`, `grupo`, `timeout`, y `requiresVerification`.
- **En Electron**: `dispatcher.ts` mapeará dinámicamente este manifiesto hacia las clases en `capacidades/`.
- **Sincronización con Voz**: Electron expondrá el manifiesto en el arranque o vía RPC. El motor LiveKit en Python se suscribirá a este registro unificado, creando las `llm.ai.Tool` dinámicamente según los `grupos` habilitados en el contexto del turno.

## 3. Interfaces de Resultado y Veracidad (Truth-1)
Toda herramienta implementada deberá cumplir la interfaz `ToolResult`:
```typescript
interface ToolResult<T> {
  status: 'success' | 'verified' | 'error' | 'hint';
  data?: T;
  message: string;
  trace_id: string;
}
```
- Las acciones mutativas (ej: eliminar un indicador) *deben* ejecutar una lectura posterior interna. Si la lectura confirma el éxito, devolverán `status: 'verified'`. Si la herramienta devuelve solo `success` cuando se requería `verified`, el orquestador abortará el mensaje del agente.

## 4. Grupos de Herramientas (Lazy Loading)
Para no abrumar al LLM con >80 herramientas en cada turno:
- **`core`**: Leer precio, OHLCV, símbolos. (Siempre activo).
- **`charting`**: Indicadores, dibujos. (Bajo demanda).
- **`workspace`**: Tabs, paneles, layouts. (Bajo demanda).
- **`pine`**: Compilación, errores. (Solo si el usuario pide programar).

## 5. Límites del Motor Técnico
El análisis técnico se implementará en Python (`apps/motor-voz/.../analisis_tecnico`) **sin dependencias pesadas** (ni Pandas ni Docker). 
- Se nutrirá pasivamente del OHLCV extraído de TradingView (vía `capacidades/datos.ts`).
- Los patrones se validarán mediante fórmulas matemáticas en crudo sobre arreglos de Python.
- Los resultados se insertarán en la memoria del turno para que el LLM los interprete, sin ejecutar trades autónomos.
