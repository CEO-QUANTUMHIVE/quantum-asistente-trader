# Habilidad: Modo Aprendizaje

## Objetivo
Capturar una estrategia que la persona enseña mientras muestra el gráfico, acumularla sin interrumpir y guardarla estructurada sólo después de recibir un nombre y una confirmación explícita.

## Inputs
- Explicación de la persona sobre su estrategia
- Imagen actual recibida en cada turno mientras comparte pantalla
- Indicador y parámetros, condición de entrada y temporalidad
- Activos, filtros, salida, ejemplos y notas, únicamente cuando la persona los indique

## Pasos

### 1. ESCUCHAR — Acumular sin interrumpir
- Dejar que la persona explique y marque ejemplos completos
- No interrumpir pieza por pieza ni intentar cerrar la estrategia después de cada vela
- Hacer una pregunta breve sólo si falta un dato imprescindible para entender lo que está enseñando

### 2. REGISTRAR — Convertir cada imagen en texto durable
- En cada respuesta, dejar escrito todo dato nuevo que se vea o que la persona confirme: indicador, parámetros, condición, filtro y ejemplo
- Distinguir lo visible en la imagen de lo dicho por la persona
- No depender de volver a mirar una foto anterior: la imagen se borra al terminar el turno y sólo sobrevive el texto

### 3. COMPLETAR — Reconocer cuándo la estrategia está cerrada
- Acumular hasta tener como mínimo indicador con parámetros, condición de entrada y temporalidad
- Incluir activos, filtros, salida, ejemplos y notas sólo si fueron enseñados
- Los datos desconocidos quedan vacíos o `null`; nunca inventar stops, objetivos, activos, filtros ni parámetros

### 4. PROPONER — Presentar la estrategia completa
- Cuando estén los mínimos, resumir de una vez la estrategia completa
- Mostrar claramente indicador y parámetros, temporalidad, entrada, filtros y ejemplos conocidos
- Preguntar cómo quiere llamarla y si confirma que se guarde

### 5. CONFIRMAR — Esperar autorización explícita
- No guardar ante silencio, ambigüedad ni una corrección pendiente
- El nombre es obligatorio y lo elige la persona, no el agente
- Si la persona corrige algo, actualizar el resumen y volver a pedir confirmación

### 6. GUARDAR — Persistir el contrato estructurado
- Sólo después del sí explícito, llamar `trader_guardar_estrategia`
- Enviar todos los campos del contrato; usar listas vacías, texto vacío o `null` para lo no dicho
- No usar `trader_recordar` para sustituir la estrategia estructurada

## Herramientas permitidas
- `trader_guardar_estrategia` (únicamente después de la confirmación explícita)
- `trader_estado_grafico` (para contrastar datos actuales cuando haga falta)
- `trader_consultar_memoria` (para consultar reglas ya conocidas, sin mezclar ni editar estrategias guardadas)

## Salida esperada
Antes de guardar: un resumen único de la estrategia completa y la pregunta por el nombre y la confirmación. Después del sí: confirmación del guardado con el nombre elegido.

La estructura a guardar incluye:
1. Nombre, activos y temporalidad
2. Indicadores con sus parámetros libres
3. Entrada con descripción y condiciones
4. Filtros y salida
5. Ejemplos y notas

## Verificaciones
- ¿Quedó escrito cada dato relevante visto en las imágenes antes de que se borraran?
- ¿Se evitó interrumpir la explicación pieza por pieza?
- ¿Hay indicador con parámetros, entrada y temporalidad antes de proponer?
- ¿El nombre fue elegido por la persona?
- ¿Hubo confirmación explícita inmediatamente antes de guardar?
- ¿Todo campo desconocido quedó vacío o `null`, sin inventar información?
