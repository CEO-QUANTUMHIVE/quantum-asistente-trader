# Indicadores Técnicos

Los indicadores son herramientas, no oráculos. Confirmar, no predecir.

## Regla de oro
**Máximo 2-3 indicadores por gráfico.** Más es ruido, no información. Cada indicador extra agrega complegidad sin agregar claridad.

## Los que importan

### RSI (Relative Strength Index)
- **Qué mide:** velocidad y magnitud de los cambios de precio
- **Configuración:** 14 períodos (default)
- **Uso:**
  - Sobrecompra: RSI > 70 (posible reversión bajista)
  - Sobreventa: RSI < 30 (posible reversión alcista)
  - Divergencia: el uso más poderoso
- **Trampa:** en tendencia fuerte, RSI puede quedarse en sobrecompra/sobreventa mucho tiempo. No es señal por sí solo.

### MACD (Moving Average Convergence Divergence)
- **Qué mide:** tendencia y momentum
- **Configuración:** 12, 26, 9 (default)
- **Uso:**
  - Cruce de líneas: señal de cambio de tendencia
  - Histograma: fuerza del movimiento
  - Divergencia: confirmación de debilidad
- **Trampa:** genera muchas señales falsas en rangos. Solo usar en tendencia.

### Medias Móviles (MA)
- **Qué miden:** dirección de la tendencia
- **Configuraciones útiles:**
  - EMA 20: tendencia corto plazo
  - EMA 50: tendencia mediano plazo
  - SMA 200: tendencia largo plazo
- **Uso:**
  - Precio encima de EMA 50 = tendencia alcista
  - Precio debajo de EMA 50 = tendencia bajista
  - Cruce de EMA 20 y 50 = señal de cambio
- **Trampa:** las medias son rezagadas. Cuando cruzan, el movimiento ya empezó.

### Bandas de Bollinger
- **Qué miden:** volatilidad
- **Configuración:** 20 períodos, 2 desviaciones estándar
- **Uso:**
  - Precio toca banda superior = posible sobrecompra
  - Precio toca banda inferior = posible sobreventa
  - Bandas estrechas = baja volatilidad (viene movimiento fuerte)
  - Bandas anchas = alta volatilidad (posible agotamiento)
- **Trampa:** el precio puede "montar" la banda en tendencia fuerte.

### Volumen
- **Qué mide:** convicción detrás del movimiento
- **Uso:**
  - Volumen alto + movimiento fuerte = movimiento legítimo
  - Volumen alto + movimiento débil = agotamiento
  - Volumen bajo + quiebre = falso quiebre probable
- **Regla:** un quiebre sin volumen es sospechoso. Siempre confirmar con volumen.

## Cómo combinarlos

### Setup de reversión
1. Precio llega a soporte/resistencia clave
2. RSI en sobrecompra/sobreventa
3. Patrón de vela de reversión (pin bar, engulfing)
4. Divergencia RSI (opcional, pero fortalece)

### Setup de continuación
1. Tendencia clara en EMA 50
2. Precio hace pullback a EMA 20
3. RSI no llega a sobrecompra/sobreventa
4. Volumen confirma el pullback como normal

## Lo que NO hacer

- **No operar solo con indicadores.** Son confirmación, no señal.
- **No usar más de 3.** Más indicadores = más confusión.
- **No ignorar el contexto.** RSI en 30 en tendencia bajista fuerte no es señal de compra.
- **No cambiar la configuración cada semana.** Si funciona, se mantiene.
- **No inventar señales.** Si no hay setup claro, no hay trade.
