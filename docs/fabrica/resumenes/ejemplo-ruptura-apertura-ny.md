---
nombre: Ejemplo_Ruptura_Apertura_NY
autor: Ejemplo (no es un trader real)
fuente: https://www.youtube.com/
activo: US30
temporalidad: M5
horario: 16-18          # hora del servidor de MT5 (apertura de NY en un broker UTC+2/+3)
tipo: ruptura
ruptura_velas: 6
lado: ambos
stop_puntos: 4000       # puntos del simbolo: en US30 con punto 0,01 son 40 puntos de indice
tp_puntos: 8000
lote: 0.01
riesgo_pct: 0.5
operaciones_max_dia: 2
---
## Reglas

1. Esperar las primeras 6 velas de 5 minutos después de la apertura de Nueva York.
2. Comprar si una vela cierra por encima del máximo de esas velas; vender si cierra por debajo del mínimo.
3. Stop fijo de 40 puntos del índice y objetivo de 80.
4. Como máximo dos operaciones por día.

## Lo que no queda claro

Es un ejemplo del formato. No es una estrategia recomendada ni probada.
