# Resumen de una estrategia de YouTube para la fábrica

Un archivo `.md` por estrategia. Arriba, entre dos líneas `---`, los datos
(`clave: valor`); abajo, el resumen en texto libre. Lo lee
`apps/motor-voz/src/motor_de_voz/fabrica/resumenes.py`.

| Clave | Obligatoria | Qué va |
|---|---|---|
| `nombre` | sí | Letras, números y `_`, empezando con letra (es el nombre del EA) |
| `autor` | sí | El canal o el trader |
| `fuente` | sí | El link del video |
| `activo` | sí | Símbolo tal cual en MT5 (US30, US30.cash, XAUUSD…) |
| `temporalidad` | sí | M1, M5, M15, M30, H1, H4, D1 |
| `horario` | no | `desde-hasta` en **hora del servidor de MT5**, por ejemplo `16-18` |
| `tipo` | no | `cruce_medias`, `rsi`, `ruptura` o `bollinger_rebote`. Si está, no hace falta la IA |
| parámetros del tipo | con `tipo` | `media_rapida`, `media_lenta`, `tipo_media` / `rsi_periodo`, `rsi_sobreventa`, `rsi_sobrecompra` / `ruptura_velas` / `bollinger_periodo`, `bollinger_desviaciones` |
| `lado` | no | `compra`, `venta` o `ambos` |
| `stop_puntos`, `tp_puntos` | sí, para que sea traducible | En puntos del símbolo. **No se inventan**: si el video no los da, no se traduce |
| `lote` | no | Por defecto 0,01 |
| `riesgo_pct`, `perdida_diaria_pct`, `operaciones_max_dia`, `lote_maximo` | no | Los límites de la estrategia (van a `trader_guardar_estrategia`) |

Sin `tipo`, la IA intenta llevar las reglas a uno de los cuatro tipos. Si la
estrategia usa algo que el sistema no sabe convertir (patrones de velas,
niveles dibujados, volumen, noticias, varias temporalidades, salidas por
tiempo, juicio del trader), dice que **no es traducible** y por qué. Esa
estrategia se escribe como EA a mano (`trader_cargar_ea`) y entra al mismo
circuito por el probador de MT5.

## Pedido para NotebookLM

Pegarlo en NotebookLM con los videos del trader como fuente:

> Resumí la estrategia de este trader en este formato exacto. Primero un bloque
> entre dos líneas `---` con: nombre (sin espacios), autor, fuente (link),
> activo, temporalidad, horario (horas desde-hasta y la zona horaria que dice
> el video), lado, stop y take profit en puntos o en precio si los da, y el
> riesgo por operación si lo dice. Después, bajo "## Reglas", las condiciones
> exactas de entrada y de salida, numeradas, con los números que usa. Bajo
> "## Lo que no queda claro", todo lo que el video deja a criterio del trader
> o no especifica. No completes con suposiciones: si un dato no está en los
> videos, escribí "no lo dice".

Después hay que pasar el horario a hora del servidor de MT5 y, si el video da
el stop en precio, a puntos. Eso lo puede hacer el asistente al cargarlo.
