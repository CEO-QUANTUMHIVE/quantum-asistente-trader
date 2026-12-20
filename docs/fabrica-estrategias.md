# Fábrica de estrategias

Pedido de Sergio (20/12/2026): agentes de IA que proponen estrategias todo el
tiempo y las hacen pasar por todo el circuito; también estrategias de traders
de YouTube resumidas con NotebookLM. Código en
`apps/motor-voz/src/motor_de_voz/fabrica/`. Es **aditivo**: no reemplaza ni
apaga nada (asistente operando por MT5, bots, replicador, guardián, libro de
señales, sombra, perfiles).

## El circuito

```
propuesta ─filtro─▶ aprobada_backtest ─probador MT5─▶ sombra ─▶ demo ─▶ esperando_ok_real ─(Sergio)─▶ real
     └──────────────────────┴────────────────────────────┴────────┴──────────▶ descartada / vuelve a sombra
```

| Paso | Quién lo sube | Qué pide |
|---|---|---|
| Filtro | solo | Entrenamiento (60 % de las velas) gana con costos; después, en el 40 % que la IA no vio: p < 0,05 ÷ pruebas hechas (Bonferroni), FB ≥ 1,2, gana en 3 de 4 tramos, gana ≥ 2 veces su costo, caída ≤ 15R, ≥ 50 operaciones |
| Probador MT5 | solo | Con spread y comisión del bróker: gana, FB ≥ 1,1, ≥ 30 operaciones, acierto parecido |
| Sombra | solo | 10 días y 20 operaciones con velas nuevas, sin degradarse. Sin EA: se calcula en Python |
| Demo | solo | 20 días, 30 operaciones, neto positivo, sin degradarse |
| Real | **solo con el ok de Sergio** | `trader_fabrica_aprobar_real` + EA con `InpSoloDemo=false` atado a una cuenta + cartel REAL de Windows |
| Bajar | solo | Acierto muy por debajo del backtest (binomial, con margen de 2 errores estándar) o caída > 1,5 × la del backtest |

La IA (Groq) propone con los números del entrenamiento y nunca ve los datos
no vistos. Cada vez que una estrategia mira los datos no vistos suma una
prueba (tabla `pruebas`, solo de agregar): la exigencia sube sola.

## Datos

`eas/fabrica/QH_ExportarVelas.mq5` exporta velas con el spread real de cada
una (por ejemplo del MT5 de Exness) a `Common/Files/QuantumTrader/datos/`. El
costo del backtest es el percentil 75 del spread en el horario de la
estrategia, más comisión y deslizamiento. El deslizamiento no está en ningún
historial: se mide en la demo.

## Uso

- Asistente: `trader_fabrica` (accion `proponer_y_probar`, `cargar_resumen`,
  `confirmar_mt5`, `revisar_sombra`, `revisar_cuenta`, `estado`, `plan`,
  `codigo_ea`) y `trader_fabrica_aprobar_real`.
- Sola en la PC: `uv run python -m motor_de_voz.fabrica ciclo --velas <csv> --cantidad 5 --vueltas 4 --horario 16-18`.
- Registro: `%LOCALAPPDATA%\QuantumTrader\fabrica-estrategias.sqlite` (`QH_FABRICA` lo cambia).

## Lo que no hace (todavía)

- Los tipos de regla son cuatro (cruce de medias, RSI, ruptura, rebote en Bollinger) con SL/TP fijos.
  Lo demás entra como EA a mano por el probador de MT5.
- No cierra por horario: una operación abierta al final del horario sigue
  hasta SL o TP.
- El orquestador arma el plan; ponerlo en MT5 pasa por la app, que hoy pone un
  bot por terminal.
- Backtest sobre velas, sin ticks: el probador de MT5 es el que manda.


## Estrategias propias y sintéticos de Deriv (20/12/2026)

- `trader_fabrica accion=registrar_propia`: una estrategia que arman la persona
  y el asistente. Entra con los parámetros que eligieron (tipo, stop, TP, lado y
  los del tipo); nada se completa solo. Origen `propia`.
- Se mide en toda la historia con costos reales (spread, comisión,
  deslizamiento), sin separar tramo no visto y sin sumar al conteo de pruebas
  de la IA. Pasa al probador de MT5 si gana neto con 30 operaciones o más;
  informa también cada mitad de la historia. Desde ahí sigue el circuito de
  siempre: MT5, sombra, demo, real solo con ok.
- Sintéticos (`bots/sinteticos.py`, `trader/sinteticos.ts`): Volatility, Boom,
  Crash, Step, Jump, Range Break, DEX y demás de Deriv. Se tratan como abiertos
  24/7 (la lectura de precio dice `sintetico: true`). Nombres con espacios y
  paréntesis y lote desde 0,001. Otros nombres: `QH_SIMBOLOS_24_7`.
- Datos: `QH_ExportarVelas` en el gráfico del sintético dentro de MT5 de Deriv;
  el archivo sale con el nombre largo (`Volatility 75 Index_M1.csv`).
