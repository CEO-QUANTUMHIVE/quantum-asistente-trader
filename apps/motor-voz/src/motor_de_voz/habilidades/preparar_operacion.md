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
- Calcular el R:R

### 4. REPETIR — Confirmar con el usuario
- Decir en voz alta: símbolo, lado, entry, stop, TP, lote, riesgo
- Pedir confirmación explícita del usuario

### 5. PREPARAR — Crear la orden
- Llamar `trader_preparar_orden` con los parámetros confirmados
- Mostrar la vista previa al usuario

### 6. VERIFICAR — Chequeos finales
- ¿La vista previa coincide con lo que se acordó?
- ¿El riesgo es el que se calculó?
- ¿No hay ninguna regla del plan violada?

### 7. ESPERAR — Confirmación del usuario
- NO enviar la orden hasta que el usuario confirme explícitamente
- Si el usuario duda, recordar: "no operar también es una posición"

## Herramientas permitidas
- `trader_estado_grafico`
- `trader_consultar_memoria`
- `trader_consultar_conocimiento` (gestión de riesgo)
- `trader_preparar_orden`
- `trader_confirmar_orden`

## Salida esperada
- Resumen de la operación propuesta
- Cálculo de riesgo y R:R
- Verificación contra las reglas del usuario
- Espera de confirmación explícita

## Verificaciones
- ¿El setup cumple TODOS los criterios de la estrategia?
- ¿El riesgo es ≤ al máximo definido por el usuario?
- ¿El horario de trading es el correcto?
- ¿No hay señales emocionales (FOMO, venganza, euforia)?
- ¿El usuario confirmó explícitamente?
