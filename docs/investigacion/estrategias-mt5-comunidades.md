# Estrategias para EAs en MT5: búsqueda fuera de StrategyQuant

19/12/2026. Amplía [estrategias-strategyquant.md](estrategias-strategyquant.md).
Los EAs están en [`eas/comunidad/`](../../eas/comunidad/).
Foco: índices (US30 primero), pedido de Sergio el 19/12.

## Resultado (19/12, solo intradía, índices, US30 primero)

### Primera de la lista: la estrategia de Sergio, `eas/QH_Bollinger_Apertura.mq5`

- **Reglas, de la llamada del 19/12:**
  - Bandas de Bollinger de 30 períodos y desviación 3 (confirmado).
  - En la apertura de Nueva York, una vela con mecha fuera de la banda: el
    máximo por encima de la superior o el mínimo por debajo de la inferior.
  - Si las bandas están planas, el mercado está lateral y se opera hacia
    adentro: mecha arriba, venta; mecha abajo, compra.
  - Si las bandas se expanden, es ruptura y se opera a favor de la banda:
    mecha arriba, compra; mecha abajo, venta.
  - Todo sale de los datos de MT5, sin visión.
  - **Multi-temporalidad (agregado en la misma llamada):** el mismo patrón en
    M1, M5, M15 y H1. Cuantas más temporalidades coinciden, más probabilidad,
    y pesan más las más altas. El EA suma un puntaje (pesos 1, 2, 3 y 4) y
    exige un mínimo de temporalidades que coincidan. Se evalúa en cada vela
    de M1, mirando la última vela cerrada de cada temporalidad.
- **Lo que queda a confirmar con Sergio.** Va como inputs con un valor por
  defecto solo para poder probar:
  1. Temporalidad: M5.
  2. Hora de la apertura en el servidor: 16:30, que es 9:30 de NY con un
     servidor GMT+2/+3.
  3. Cuánto tiempo después de la apertura se busca la mecha: 30 minutos.
  4. Cómo se mide la expansión: ancho de bandas ÷ su media de 20 velas, con
     1,2 o más = expansión y menos = lateral.
  5. Si cuenta cualquier mecha fuera o solo una "grande": hoy cuenta
     cualquiera; no se inventó una medida.
  6. Stop: 1×ATR(14).
  7. Objetivo: 1,5×ATR(14).
  8. Máximo de operaciones por día: 1.
  9. Si se cierra todo al final de la sesión: sí.
  10. Riesgo por operación: 0,5%.
  11. Spread máximo: sin filtro.
  12. Si la vela con mecha en las dos bandas se opera: hoy no.
  13. "Rechaza la banda": la vela cierra adentro de la banda (es mi lectura).
  14. Pesos por temporalidad: M1=1, M5=2, M15=3, H1=4; peso 0 = no se mira.
  15. Mínimo de temporalidades que coincidan: 2. Puntaje mínimo: sin mínimo.
  16. Si alguna temporalidad apunta al revés: no se opera.
  17. Filtro de volatilidad, ATR mínimo y máximo en puntos: sin filtro.
  18. Si la H1 cuenta antes de la apertura: la última vela H1 cerrada a las
      9:30–10:00 NY es, en buena parte, de antes de la apertura.
- **Abogado del diablo:** con desviación 3, que el precio toque la banda pasa
  poco. En una ventana de 30 minutos después de la apertura pueden salir
  bastante menos de 250 operaciones en el año. El probador lo va a decir. Si
  son menos de unas 100, un año no alcanza para juzgarla.


Sergio pidió estrategias intradía que operen varias veces por semana, sin swing,
probadas en el Strategy Tester con el último año (dic 2025 a dic 2026).

| # | EA | Lógica | Velas | Operaciones esperadas en 1 año | Evidencia |
| --- | --- | --- | --- | --- | --- |
| 1 | `QH_UltimaMediaHora.mq5` | si de ayer a las 10:00 NY subió, compra a las 15:30 y cierra a las 16:00 (al revés si bajó) | M1 | hasta unas 250 (una por día de bolsa) | **la mejor:** revista arbitrada (Gao, Han, Li y Zhou, *JFE* 2018), replicada en otros activos de 1974 a 2020 |
| 2 | `QH_MomentoIntradia_Ruido.mq5` | rompe la "zona de ruido" del día, sigue el movimiento y sale bajo el VWAP o al cierre | M30 | no lo sé: puede entrar más de una vez por día, hay que contarlas en el probador | backtest académico neto de costos, sin réplica independiente |
| 3 | `QH_FadeGap.mq5` | si NY abre lejos del cierre de ayer, opera en contra buscando cerrar el gap | M1 | no lo sé: depende del filtro de gap (0,15% a 0,60%); contarlas en el probador | **floja:** un solo estudio práctico, sin stops y sin fuera de muestra |

**Abogado del diablo, lo que más importa:**

- **Los costos son el riesgo número uno.** En el paper de la última media hora
  la ganancia es del orden del 6,7% anual **antes de costos**, repartida en
  unas 250 operaciones. Eso deja muy poco por operación, y el spread del CFD
  de US30 puede comérselo entero.
  - Los tres EAs traen `InpSpreadMaxPuntos`, un filtro de spread máximo para
    entrar.
  - En el probador hay que cargar el spread real (o "spread actual") y la
    comisión del broker. Si no, el resultado no sirve.
- **Un año es poco.** Con 100 a 250 operaciones de ventaja chica, un año bueno
  o malo puede ser suerte.
  - Recomiendo mirar también 2023–2025 como control: no para elegir
    parámetros, sino para ver si el resultado se sostiene.
  - Regla práctica: con menos de unas 100 operaciones en el año, no saquemos
    conclusiones.
- **La ruptura del rango de apertura (ORB) sigue descartada.** Dos réplicas
  independientes dan neto cero después de costos.
- **Quedan los archivos, fuera de foco.** RSI(2), cambio de mes y Donchian son
  swing; se pueden retomar más adelante.

### Alta frecuencia en índices sintéticos: lo que haría falta (para después)

- **No es HFT de verdad.** Con MT5 de minorista no se hace HFT: cada orden va y
  vuelve al servidor del broker en decenas de milisegundos o más, y la ejecuta
  el broker. Lo posible es scalping rápido, no HFT.
- **No hay de dónde sacar ventaja.** Los índices sintéticos (Deriv) no tienen
  un mercado detrás. Según el propio broker, salen de un generador de números
  aleatorios.
  - Si eso es cierto, no hay flujo de órdenes ni información que aprovechar.
  - El resultado esperado de cualquier estrategia es menos el spread y la
    comisión. Un backtest que gana ahí es, casi seguro, sobreajuste.
- **La infraestructura no crea ventaja.** Un VPS en el mismo datacenter que el
  servidor del broker baja la latencia pero no crea ventaja. Además, el
  arbitraje de latencia suele estar prohibido en los términos del broker.
- **Antes de invertir tiempo:** leer los términos del broker sobre EAs de alta
  frecuencia y medir en demo el spread y el deslizamiento reales.

## Cómo se hizo y qué no se pudo ver

- Desde la nube **no abren** mql5.com, strategyquant.com, darwinex.com ni Reddit.
  Todo sale de fragmentos de búsqueda web. Ningún número de abajo fue verificado
  contra la fuente completa, salvo que se diga lo contrario.
- Criterio para entrar: reglas **completas** y públicas (entrada, salida, stop,
  tamaño) o código publicado, y que se puedan escribir en MQL5 sin SQX.
- La evidencia se separa en tres niveles:
  - **dinero real**: cuentas reales o fondos que operan la familia de estrategias;
  - **fuera de muestra**: probada en datos que no se usaron para elegirla;
  - **backtest**: solo en la muestra con la que se diseñó.
- No apareció **ninguna** estrategia que tenga las reglas completas publicadas y,
  a la vez, un historial verificado en Myfxbook o MQL5 Signals. Las cuentas
  verificadas son de EAs comerciales con código cerrado. Las reglas abiertas
  tienen papers y réplicas, no cuentas. Por eso el ranking pesa más la
  evidencia independiente que la rentabilidad anunciada.

## Las 3 elegidas para índices (US30 primero)

Foco pedido por Sergio: que el asistente opere **índices** con trading
algorítmico. Las tres corren en US30, US500, US100 y GER40.

| # | EA | Lógica | Temporalidad | Evidencia más fuerte |
| --- | --- | --- | --- | --- |
| 1 | `QH_RSI2_Indices.mq5` | compra de caídas con tendencia | D1 | fuera de muestra, autodeclarada |
| 2 | `QH_FinDeMes_Indices.mq5` | efecto cambio de mes | D1 + hora | académica, 34 de 38 países |
| 3 | `QH_MomentoIntradia_Ruido.mq5` | momentum en sesión de NY | M30 | backtest académico neto de costos |

Las dos primeras son solo compras y pasan poco tiempo en el mercado: menos
swap, pero también menos operaciones para juzgarlas. La tercera es la única
que vende y la única intradía (no paga swap).

### 1. RSI(2) de Connors: compra de caídas en índices (D1)

EA: `QH_RSI2_Indices.mq5`

- **Reglas:**
  - compra si el cierre está sobre la SMA(200) y el RSI(2) está bajo 10;
  - vende en el primer cierre sobre la SMA(5);
  - se agregó una salida por tiempo a los 10 días y un stop de emergencia a
    3×ATR (Connors no usaba stop).

  Fuente: Connors y Alvarez, *Short Term Trading Strategies That Work* (2008).
- **Evidencia, nivel fuera de muestra, autodeclarada:** un autor de MQL5
  ("Buying dips in stock indices") la eligió con datos de 2012–2018 y la
  probó en 2019–2026 sobre 10 índices. Informa:
  - alrededor de **2% anual** con riesgo prudente;
  - en MT5, 4 índices de 2020 a 2026, factor de beneficio 1,44 y drawdown 6,5%.

  Una segunda nota del mismo autor dice que pasó un test fijado de antemano en
  28 mercados que no usó para elegirla.
- **Abogado del diablo:**
  - ese autor **vende** un EA de esta familia;
  - el mismo autor advierte que muchos backtests de índices omiten el swap
    nocturno de los CFD;
  - un trabajo del IESE ("BTD USA") encuentra que comprar caídas rinde menos
    cuanto más larga es la muestra;
  - depende de que el mercado esté en tendencia alcista, y en una caída fuerte
    el filtro SMA(200) llega tarde.
- **Cómo probarla:** US30, US500 y US100 en D1. Modelá el swap real del broker.

### 2. Cambio de mes en índices (D1, con hora de entrada)

EA: `QH_FinDeMes_Indices.mq5`

- **Reglas:**
  - compra cerca del cierre del último día hábil del mes;
  - vende cerca del cierre del 3.er día hábil del mes nuevo;
  - stop de emergencia a 3×ATR(14) y un filtro SMA opcional, apagado por
    defecto (los estudios no lo usan).
- **Evidencia, nivel académico, con réplicas fuera de muestra:**
  - Ariel (1987) y Lakonishok y Smidt (1988) en EE.UU.; hay además un estudio
    del Dow desde 1900 (no pude ver hasta qué año ni qué concluye);
  - McConnell y Xu (2008) lo confirman en 34 de 38 índices de distintos países;
  - Giovanis (2014): presente en 19 de 20 países.
- **Abogado del diablo:**
  - no encontré ningún test en US30 o US500 de 2015 en adelante;
  - Giovanis lo ve más débil en 2010–2013;
  - el EA calcula el último día hábil por calendario (lunes a viernes), así que
    un feriado de EE.UU. a fin de mes lo corre un día;
  - son unas 12 operaciones por año, así que hacen falta muchos años de datos
    para distinguir ventaja de suerte.
- **Cómo probarla:** US30 y US500, D1, desde el historial más largo que dé el
  broker, con el swap real. Con servidor GMT+2/+3, la hora 22:45 equivale a
  las 15:45 de Nueva York.

### 3. Momentum intradía por "zona de ruido" (Zarattini, Aziz y Barbon), US500/US30 (M30)

EA: `QH_MomentoIntradia_Ruido.mq5`

- **Reglas:**
  - para cada hora, la "zona de ruido" es el promedio de 14 días de cuánto se
    alejó el precio de la apertura a esa hora;
  - compra si el precio cierra sobre la banda superior y vende si cierra bajo
    la inferior;
  - el trailing es max/min(banda, VWAP);
  - cierra todo al final de la sesión;
  - el tamaño se fija con un objetivo de volatilidad del 2% diario.
- **Evidencia, nivel backtest académico:** Swiss Finance Institute WP 24-97
  (2024, revisado 2025), 4.º puesto en los Quantpedia Awards 2025. Declara,
  **neto de costos**, 1.985% total, 19,6% anual y Sharpe 1,33 en SPY entre
  2007 y 2024.
- **Abogado del diablo:**
  - **no encontré ninguna réplica independiente con costos**;
  - el paper es sobre el ETF con apalancamiento de hasta 4, y acá corre en un
    CFD con spread y apalancamiento 1 por defecto;
  - el VWAP usa volumen de ticks;
  - las reglas salen de resúmenes, no pude abrir el PDF: **verificalas contra
    el paper** antes de confiar en el EA.

  Es la más prometedora en papel y la menos probada fuera del papel.
- **Cómo probarla:** US500 en M30, con "cada tick basado en ticks reales". La
  hora de la sesión va en hora del servidor (16:30 = 9:30 de NY con un
  servidor GMT+2/+3).

## Fuera del top de índices: tendencia Donchian

EA: `QH_Tendencia_Donchian.mq5`. Era la n.º 1 cuando la búsqueda incluía FX,
y sigue siendo la de **evidencia más fuerte** (dinero real de CTAs). Quedó
afuera porque esa evidencia es de carteras diversificadas, no de un solo
índice. Corre igual en US30 D1, si se quiere comparar.

- **Reglas:**
  - entra cuando el cierre rompe el máximo o el mínimo de las 55 velas previas;
  - sale cuando rompe el canal opuesto de 20;
  - stop a 2×ATR(20);
  - el lote se calcula para que tocar el stop cueste un % fijo del capital.

  Es la forma del "Sistema 2" de las reglas Turtle, que son públicas.
- **Evidencia, nivel dinero real:** el momentum de series temporales (Moskowitz,
  Ooi y Pedersen 2012, *Journal of Financial Economics*) aparece en futuros de
  índices, divisas, materias primas y bonos. Hurst, Ooi y Pedersen (AQR, 2017)
  lo encuentran rentable en promedio a lo largo de 137 años, también en
  forwards de divisas. Es lo que operan los CTAs con dinero de clientes.
- **Abogado del diablo:**
  - la evidencia es de **cartera diversificada**; en FX solo el edge es más
    flaco y una BIS (WP 366) muestra que es sensible a los costos;
  - hay rachas planas o negativas que duran años (no tengo las fechas
    verificadas acá);
  - en un test con canal 20, citado en Wikipedia, salió 35% de acierto y
    ninguna ventaja.

  Que haya pocas operaciones y muchas pérdidas chicas es lo esperado en esta
  familia, no una señal de que está rota.
- **Cómo probarla:** EURUSD, GBPUSD, USDJPY, AUDUSD, USDCAD y USDCHF, en D1,
  10 años o más. Juzgala por cartera, no por par.

## Descartada: ruptura del rango de apertura (ORB, Zarattini y Aziz 2023)

Era la candidata obvia para índices: reglas completas, un paper muy citado
("Can Day Trading Really Be Profitable?", SSRN 4416622) y retornos anunciados
enormes. Dos réplicas independientes la tiran:

- **MQL5, "replicated on five indices: gross reproduced, net zero":** reproduce
  la ventaja bruta en NQ (+0,13 R), pero neta de costos ningún índice se
  distingue de cero y cuatro de cinco dan negativo.
- **QuantConnect, test pre-registrado con órdenes reales en futuros de NQ:**
  Sharpe de −0,18 y −0,005 R por operación. Solo 2017 y 2018 fueron
  positivos.

El paper suponía cero slippage, y la entrada con orden stop en la apertura es
justo donde más se pierde. No se escribió EA.

## Lo que sigue (PC)

1. Compilar los 3 en MetaEditor. **No se compilaron**: no hay MetaEditor en la
   nube. Pueden tener errores de compilación chicos.
2. Correr cada uno en el probador con los símbolos y temporalidades de arriba,
   modelando spread y swap reales.
3. Separar los datos: elegir parámetros con lo anterior a 2020 y mirar el
   resultado de 2020 en adelante sin tocar nada. Si solo anda con los
   parámetros por defecto en todo el período, eso no prueba nada.
4. Recién después, la cuenta demo. Los cuatro traen `InpSoloDemo = true` y
   números mágicos distintos (26121901 a 26121904), para poder correrlos juntos.

## Pedidos puntuales para la PC (desde la nube no abren)

Abrir y anotar el dato, sin adivinarlo:

0. https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf
   (paper de la última media hora): confirmar si la señal usa también la
   media hora 12 (15:00–15:30) y cuál es el retorno medio por operación.
1. https://www.mql5.com/en/blogs/post/778376 y https://www.mql5.com/en/blogs/post/783059:
   parámetros exactos de la compra de caídas (umbral, salida, costos) y si
   publica la lista de 28 mercados.
2. https://www.mql5.com/en/blogs/post/776235: tabla neta por índice, sobre todo
   US30 (DJ).
3. PDF del paper de Zarattini, Aziz y Barbon (SFI WP 24-97): fórmula exacta de
   la banda (ajuste por gap), del stop y del tamaño. Cotejar con
   `QH_MomentoIntradia_Ruido.mq5`.
4. En el MT5 del broker: swap largo y corto de US30 y US500, y la hora del
   servidor contra la de Nueva York en verano e invierno.

## Fuentes

- Gao, Han, Li y Zhou 2018: https://econpapers.repec.org/RePEc:eee:jfinec:v:129:y:2018:i:2:p:394-414 y https://www3.nd.edu/~zda/intramom.pdf
- Gap fade en ES: https://mypivots.com/gapfill
- Zarattini y Aziz, ORB: https://papers.ssrn.com/abstract=4416622
- Réplica del ORB en 5 índices: https://www.mql5.com/en/blogs/post/776235
- Réplica pre-registrada del ORB en NQ: https://www.quantconnect.com/forum/discussion/21814/opening-range-breakout-on-nasdaq-100-futures-pre-registered-replicated-with-real-orders-failed-out-of-sample/
- Zarattini, Aziz y Barbon, momentum intradía: https://www.sfi.ch/fr/publications/n-24-97-beat-the-market-an-effective-intraday-momentum-strategy-for-s-p500-etf-spy
- Resumen de CXO Advisory: https://www.cxoadvisory.com/momentum-investing/complex-intraday-time-series-momentum-strategy-applied-to-spy/
- RSI(2): https://chartschool.stockcharts.com/table-of-contents/trading-strategies-and-models/trading-strategies/rsi-2
- Compra de caídas fuera de muestra: https://www.mql5.com/en/blogs/post/778376 y https://www.mql5.com/en/blogs/post/783059
- Sesgo alcista y swap en backtests de índices: https://www.mql5.com/en/blogs/post/785103
- IESE, BTD: https://blog.iese.edu/jestrada/files/2026/06/BTD-USA.pdf
- Efecto cambio de mes (Giovanis 2014 y otros): https://e-space.mmu.ac.uk/620963/8/Turn%20of%20the%20Month%20effect.pdf y https://quantpedia.com/an-examination-of-the-turn-of-the-month-effect/
- Moskowitz, Ooi y Pedersen: https://papers.ssrn.com/abstract=2089463 (datos: https://www.aqr.com/insights/datasets/time-series-momentum-original-paper-data)
- Hurst, Ooi y Pedersen (137 años): https://fairmodel.econ.yale.edu/ec439/hurst.pdf
- BIS WP 366, momentum en divisas y costos: https://www.bis.org/publ/work366.pdf
- Cómo leer Myfxbook: https://www.mql5.com/en/blogs/post/779425
