# Memoria para agentes: Memanto y alternativas (19/12/2026)

## Veredicto

**Memanto no se acopla al asistente y es pesado. La recomendación es seguir con
la memoria propia (Neon + pgvector + MiniLM local + filtro en Groq) y copiar
algunas ideas.**

- **Ninguna alternativa encaja sin romper la regla de que el usuario no
  configura nada.** Todas agregan otra base de datos, un servidor aparte o una
  cuenta externa. La única excepción es Mem0, que tiene sus propios problemas.
- **Lo que ya está en `quantumcore/revision-nube` hace lo central de lo que
  ofrecen:**
  - extraer sólo lo importante (`recuerdos.py` y `episodios.py`);
  - no duplicar paráfrasis: se compara por similitud de vectores, no por hash;
  - marcar lo viejo como vencido en vez de acumularlo (`vencido_en` y
    `reemplazado_por` en los recuerdos);
  - recuperar sólo lo relevante en cada pedido.

## Memanto 0.3.4 (moorcheh-ai/memanto)

Esto se verificó leyendo el código del paquete en PyPI. **No se probó:**
necesita credenciales o Docker, y no hay ninguna de las dos cosas en este
entorno.

- **Qué es:** una capa (CLI, FastAPI y cliente Python) que va arriba de
  **Moorcheh**. Moorcheh es el que guarda, busca y llama al LLM. Se usa de una
  de estas dos formas:
  - en la nube, con una API key de Moorcheh;
  - en local, con Docker y un servidor en `localhost:8080`, más Ollama.
- **Contra Neon y pgvector:** no hay ningún camino. Unificarlo sería reemplazar
  la memoria por la de Moorcheh, no conectarlas.
- **Cómo guarda:**
  - `remember()` guarda el texto crudo y lo clasifica con reglas escritas en
    inglés.
  - `extract()` sí resume con un LLM, pero el LLM lo pone Moorcheh. En la nube,
    por defecto es Claude Sonnet servido por ellos. No usa Groq ni una cuenta
    de Anthropic propia.
- **MCP:** no trae un servidor MCP propio. Sólo configura agentes de código
  para que se conecten a él.
- **Licencia y tamaño:** Apache-2.0, unas 41.900 líneas.
- **Madurez:** no se pudo ver la actividad del repo en GitHub. Según una nota
  de prensa sin contrastar, tiene poca tracción independiente.
- **Ideas que vale copiar:**
  - búsquedas temporales: "qué sabía a tal fecha", "qué cambió desde";
  - detección de conflictos entre recuerdos.

## Alternativas (versiones sacadas de PyPI)

| Opción | ¿Sólo con Postgres y pgvector? | ¿Groq y Anthropic? | Peso | Notas |
| --- | --- | --- | --- | --- |
| Mem0 2.2.1 | Sí | Sí | 56 dependencias, 2 llamadas al LLM por escritura | Es el único que encaja técnicamente; ver lo que dicen los foros |
| Graphiti / Zep | No: Neo4j, FalkorDB u otra base de grafos | Sí; Groq por un cliente genérico | Entre 6 y 10 llamadas al LLM por charla | Tiene MCP. Advierte fallas con modelos sin salida estructurada |
| Letta | No: un servidor propio | No verificado | Un runtime entero | El servidor V1 quedó archivado |
| LangMem 0.0.30 | Sí (LangGraph) | Anthropic sí | Te ata a LangGraph | Sin versiones desde octubre de 2025 |
| Cognee | Postgres sólo como demo; la versión de producción es paga | Sí | 145 dependencias y Docker | |
| Memobase | No: también Redis y un servidor | Sí, por API compatible con OpenAI | Servidor aparte | |
| MemOS | No: Neo4j y Qdrant | No verificado | Pesado | |

## Lo que dicen los usuarios (no es documentación)

- **Mem0:**
  - Según la discusión de GitHub mem0ai/mem0#4787, un hecho dicho con otras
    palabras suele quedar duplicado, y las contradicciones se guardan las dos.
  - La deduplicación sólo colapsa coincidencias exactas. No lo verificamos.
- **Benchmarks:** Mem0 publica 94,4 en LongMemEval; terceros lo midieron en
  49,0. El dato sale de un resumen del buscador; el artículo original no se
  pudo abrir.
- **Graphiti:** su propio blog reconoce que la deduplicación generaba nodos
  duplicados y llamadas caras al LLM.
- **Fuentes que no se pudieron leer:** Reddit y Hacker News están bloqueados
  desde esta sesión. Lo de r/AI_Agents sale de un resumen secundario.

## Ideas para la memoria propia, de menor a mayor esfuerzo

1. **Guardar en cada tema la cita textual de origen.** Los recuerdos ya
   guardan `evidencia`; los temas no. Así un dato inventado al resumir se
   puede auditar.
2. **Validar con Pydantic la respuesta del modelo** y guardar el motivo cuando
   falla (regla 4 de `CLAUDE.md`), en lugar de descartar en silencio.
3. **Un perfil chico y fijo de la persona,** como en Memobase: estilo,
   instrumentos, riesgo. Ya existe en parte: son los 40 recuerdos fijos del
   prompt.
4. **Búsquedas temporales,** como en Memanto: "qué cambió desde la semana
   pasada".

## Riesgos de seguir con lo propio

- **Es trabajo continuo:** calidad de extracción, duplicados y conflictos.
- **Recuperación en castellano:** que el MiniLM de 384 dimensiones recupere
  peor en castellano que un modelo más grande no está medido.
