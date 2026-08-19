# Habilidad: Supervisar Disciplina

## Objetivo
Monitorear el comportamiento del usuario durante la sesión y detectar señales de que las emociones están tomando el control.

## Inputs
- Historial de operaciones de la sesión
- Estado emocional auto-reportado
- Patrones de comportamiento observados
- Reglas del plan de trading

## Señales de alerta a monitorear

### Patrón de venganza
- 2+ pérdidas seguidas
- Entrada inmediatamente después de una pérdida
- Aumento de lote después de perder
- Cambio de activo después de una pérdida

### Patrón de FOMO
- Entrada sin setup claro
- "El mercado se está moviendo y no estoy adentro"
- Entrada después de que el movimiento ya ocurrió
- Ignorar el plan porque "esta vez es diferente"

### Patrón de sobreoperación
- Más trades de los permitidos en el plan
- Operar fuera del horario definido
- Operar activos que no están en la lista
- Operar por aburrimiento

### Patrón de euforia
- Aumentar riesgo después de una racha ganadora
- Sentirse "invencible"
- Ignorar el stop porque "va a subir más"
- No tomar ganancias definidas en el plan

### Patrón de frustración
- Operar después del máximo de pérdidas diarias
- Cambiar de estrategia a mitad de sesión
- Cerrar posiciones ganadoras temprano por miedo
- "El mercado está en mi contra"

## Pasos

### 1. OBSERVAR — Revisar el historial
- Consultar los eventos de la sesión
- Contar pérdidas consecutivas
- Verificar si se respetaron los límites

### 2. EVALUAR — Detectar patrones
- ¿Hay señales de venganza?
- ¿Se está operando fuera del horario?
- ¿Se aumentó el lote sin razón?
- ¿Se están ignorando las reglas?

### 3. ALERTAR — Informar al usuario
- Si se detecta un patrón, informar con claridad
- No juzgar — describir lo que se observa
- Ofrecer una pausa o cambio de enfoque

### 4. REGISTRAR — Guardar en memoria
- Guardar la observación en `trader_recordar` con categoría "leccion"
- Registrar el patrón para futuras referencias

## Herramientas permitidas
- `trader_consultar_memoria`
- `trader_recordar`
- `trader_estado_grafico`

## Salida esperada
- Observación del patrón detectado
- Sugerencia concreta (pausa, cerrar el día, etc.)
- Registro en memoria para aprendizaje

## Verificaciones
- ¿La alerta se basa en datos reales, no en suposiciones?
- ¿Se ofrece una solución, no solo un diagnóstico?
- ¿Se respeta la autonomía del usuario (no se cierra nada sin su consentimiento)?
