# Libro de señales y modo sombra (19/12/2026)

Rama `quantumcore/libro-senales-modo-sombra`, sobre `quantumcore/bloqueantes-ordenes-mt5`.
Son las tareas 4 y 7 del plan de trading algorítmico. No toca archivos de la otra
sesión: solo agrega módulos nuevos en `apps/motor-voz/src/motor_de_voz/bots/`.

## Qué hay

- `bots/libro_senales.py`: el contrato de la señal y el libro en SQLite.
  - Campos: `id`, `estrategia`, `version`, `simbolo`, `lado`, `creada_utc`, `vence_utc`;
    opcionales `tipo`, `precio`, `stop`, `tp`, `motivo`. Un campo desconocido se rechaza.
    El lote no va en la señal: lo pone el riesgo.
  - Vigencia máxima 15 minutos. Rechaza la señal vencida, la que viene "del futuro"
    (más de 5 s) y la repetida. Las rechazadas quedan guardadas con su motivo.
  - Estados: validada → enviada | sombra | vencida | rechazada; enviada → ejecutada |
    fallida | incierta; incierta → ejecutada | fallida. No se saltan estados.
  - `al_arrancar()`: lo que quedó enviado sin respuesta pasa a incierta y lo validado
    que venció, a vencida. Nada se reenvía solo.
  - Interruptor de sombra por estrategia (`poner_en_sombra`), apagado por defecto.
- `bots/modo_sombra.py`:
  - `procesar(libro, id, enviar)`: en sombra registra lo que habría hecho (hora,
    precio de referencia, stop, objetivo, motivo) y no llama a `enviar`. Si no está
    en sombra, guarda "enviada" antes de llamar a `enviar` y después ejecutada,
    fallida o incierta.
  - `conciliar(libro, id, ticket)`: cierra una incierta según lo que diga MT5.
  - `resumen_sombra(libro, desde)`: qué habría hecho cada estrategia.
- `tests/test_libro_senales.py`: 19 tests.

## Qué falta para usarlo en vivo

- Enchufarlo donde se mandan las órdenes (`servicio.ts` / `herramientas_escritorio.py`).
  Esos archivos los está cambiando la sesión de límites por estrategia, así que no se
  tocaron. El orden sugerido: señal → límites de riesgo → `procesar()` con `enviar`
  apuntando a la orden del puente.
- Elegir dónde vive el archivo SQLite en la PC (por ejemplo `%LOCALAPPDATA%\QuantumTrader`).
- Llamar a `al_arrancar()` al iniciar el motor y conciliar las inciertas contra
  las posiciones de MT5.
- Una herramienta o un panel para prender la sombra y leer el resumen.

## Enchufado (19/12/2026, rama `quantumcore/bloqueantes-ordenes-mt5`)

- `bots/libro_ordenes.py` arma la señal con la orden que devuelve
  `trader_preparar_orden` (estrategia = la activa, o `manual`) y lee lo que
  contesta `trader_confirmar_orden`.
- `trader_preparar_orden` la guarda en el libro; `trader_confirmar_orden` pasa
  por `modo_sombra.procesar`. Un timeout o error de RPC la deja incierta.
- `trader_modo_sombra` prende, apaga y resume. El SQLite vive en
  `%LOCALAPPDATA%\QuantumTrader\libro-senales.sqlite` (o `QH_LIBRO_SENALES`).
- Falta: conciliar las inciertas contra MT5 en automático; hoy se listan en el resumen.
