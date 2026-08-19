# Habilidad: Analizar Gráfico

## Objetivo
Realizar un análisis completo del gráfico actual, identificando tendencia, niveles clave, setups potenciales y riesgos.

## Inputs
- Estado actual del gráfico (de trader_estado_grafico)
- Temporalidad principal y temporalidades de confirmación
- Estrategia activa del usuario (si existe)

## Pasos

### 1. OBSERVAR — Capturar estado
- Llamar `trader_capturar_estado` para tener el snapshot base
- Llamar `trader_estado_grafico` para obtener datos completos

### 2. ANALIZAR — Tendencia y estructura
- Identificar la tendencia en el diario (alcista/bajista/rango)
- Marcar los HH/HL o LH/LL
- Identificar los niveles clave de soporte y resistencia

### 3. CONFIRMAR — Multi-temporalidad
- Si el usuario pide análisis multi-temporal, usar `trader_multi_temporalidad`
- Comparar la estructura entre temporalidades

### 4. EVALUAR — Indicadores
- Revisar los indicadores activos y sus valores
- Buscar divergencias entre precio e indicadores
- Evaluar si los indicadores confirman o contradicen la estructura

### 5. IDENTIFICAR — Setup
- ¿Hay un setup claro según la estrategia activa?
- ¿El precio está en zona de valor?
- ¿La relación R:R es favorable?

### 6. INFORMAR — Resumen
- Tendencia identificada
- Niveles clave
- Setup (si lo hay) con entry, stop, TP
- Advertencias (si las hay)
- Estado emocional sugerido (si detectas señales de FOMO, venganza, etc.)

## Herramientas permitidas
- `trader_estado_grafico`
- `trader_capturar_estado`
- `trader_multi_temporalidad`
- `trader_consultar_conocimiento` (para cargar conocimiento relevante)
- `trader_consultar_memoria` (para verificar reglas del usuario)

## Salida esperada
Un análisis estructurado que incluya:
1. Tendencia (con temporalidad)
2. Niveles clave (soportes/resistencias)
3. Setup (si existe) con entry, SL, TP, R:R
4. Advertencias (emociones, riesgo, contexto)
5. Recomendación (operar / esperar / observar)

## Verificaciones
- ¿El análisis se basa en datos reales del gráfico, no en suposiciones?
- ¿Los niveles se identificaron con criterios claros (2+ toques, rechazo)?
- ¿El R:R cumple el mínimo de la estrategia?
- ¿Se verificó el estado emocional del usuario?
