# Habilidad: Preparar Operación

## Objetivo
Guiar al usuario paso a paso para preparar una operación, verificando que cumpla todos los criterios del plan antes de enviarla.

## Inputs
- Estado del gráfico
- Estrategia activa
- Memoria del usuario (reglas, límites)
- Indicación del usuario (qué quiere operar)

## Pasos

### 1. VERIFICAR — ¿Hay setup?
- Consultar `trader_estado_grafico`
- ¿El setup cumple los criterios de la estrategia activa?
- Si no hay setup claro, informar y sugerir esperar

### 2. RECORDAR — ¿Qué dice el plan?
- Consultar `trader_consultar_memoria` con "reglas" o "límites"
- ¿El usuario tiene reglas que apliquen? (máximo de pérdidas, horario, etc.)
- ¿Hay alguna regla que se esté por violar?

### 3. CALCULAR — Gestión de riesgo
- Calcular el lote según el % de riesgo definido
- Verificar que el stop cumpla la distancia mínima/máxima
- Calcular el R:R — si el usuario dio una relación ("1 a 2") en vez de un
  precio de take profit, mandala como `ratio`/`ratioRiesgoBeneficio` a
  `trader_dibujar_long_position`/`short_position` o `trader_preparar_orden`;
  el take profit se calcula solo, nunca a mano.

### 4. EVALUAR — Puntaje de confluencias
No es una estadística real ni reemplaza un backtest — es un chequeo rápido de
cuántas cosas están a favor antes de proponer la entrada. Nunca inventar un
porcentaje de acierto: no hay datos de backtesting reales detrás de un número
así, y decir "70% de probabilidad" sin eso es engañoso.

Chequear estos cinco puntos (de `estructura_mercado`, `accion_precio` y
`patrones_grafico`):
1. ¿La tendencia del diario está a favor de la entrada?
2. ¿Hay un nivel clave (soporte/resistencia, zona de valor) respetado?
3. ¿Confirma un patrón de vela o un patrón gráfico (no contra la tendencia)?
4. ¿El indicador no diverge en contra?
5. ¿El R:R es ≥ 1:1.5?

Contar cuántos se cumplen → **Alta** (4-5), **Media** (2-3), **Baja** (0-1).
Decir el puntaje y por qué, no solo la etiqueta — "confianza media: tendencia
a favor y R:R de 1:2, pero sin patrón claro en el nivel".

### 5. REPETIR — Confirmar con el usuario
- Decir en voz alta: símbolo, lado, entry, stop, TP, lote, riesgo, puntaje de
  confluencias
- Pedir confirmación explícita del usuario

### 6. PREPARAR — Crear la orden
- Llamar `trader_preparar_orden` con los parámetros confirmados
- Mostrar la vista previa al usuario

### 7. VERIFICAR — Chequeos finales
- ¿La vista previa coincide con lo que se acordó?
- ¿El riesgo es el que se calculó?
- ¿No hay ninguna regla del plan violada?

### 8. ESPERAR — Confirmación del usuario
- NO enviar la orden hasta que el usuario confirme explícitamente
- Si el usuario duda, recordar: "no operar también es una posición"

## Herramientas permitidas
- `trader_estado_grafico`
- `trader_consultar_memoria`
- `trader_consultar_conocimiento` (gestión de riesgo, patrones gráficos)
- `trader_dibujar_long_position` / `trader_dibujar_short_position`
- `trader_preparar_orden`
- `trader_confirmar_orden`

## Salida esperada
- Resumen de la operación propuesta
- Cálculo de riesgo y R:R
- Puntaje de confluencias (Alta/Media/Baja) con su razón, nunca un porcentaje
- Verificación contra las reglas del usuario
- Espera de confirmación explícita

## Verificaciones
- ¿El setup cumple TODOS los criterios de la estrategia?
- ¿El riesgo es ≤ al máximo definido por el usuario?
- ¿El horario de trading es el correcto?
- ¿No hay señales emocionales (FOMO, venganza, euforia)?
- ¿El usuario confirmó explícitamente?
