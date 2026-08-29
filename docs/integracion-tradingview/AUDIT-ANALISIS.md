# Auditoría Técnica y Propuesta de Implementación Ligera (AUDIT-3)

## 1. Información del Repositorio
- **SHA Auditado:** a7e22e1314597faba05305ea294ac15e2525f1b2

## 2. Identificación de Componentes Actuales
- **Fuentes de datos:** TradingView Screener API (`tradingview-screener`), TradingView TA (`tradingview_ta`), Yahoo Finance API (`yahoo_finance_service.py`), Marketaux (Noticias), EGX (Bolsa de Egipto).
- **Indicadores Técnicos (Pure Python):** EMA, SMA, RSI, Bollinger Bands, MACD, ATR, Supertrend, Donchian Channel (en `indicators_calc.py`).
- **Patrones de Velas (Candlestick Patterns):** Se implementan mediante lógicas genéricas de puntuación (`calculate_candle_pattern_score`, velas consecutivas alcistas/bajistas) en `screener_service.py`. No hay detección explícita local de patrones clásicos.
- **Análisis Multi-temporal (Multi-timeframe):** `fetch_multi_timeframe_patterns` evalúa múltiples temporalidades (ej. 1h, 4h, 1D) cruzando datos remotos de TradingView.
- **Screeners:** Soporte para cripto, acciones (EGX, mercado general) y futuros, basándose fuertemente en el paquete `tradingview-screener`.
- **Backtesting:** Implementación pura en Python sin dependencias (vía `backtest_service.py`), soportando _walk-forward_, métricas y _equity curves_ (RSI, Bollinger, MACD, EMA Cross, Supertrend, Donchian).
- **Dependencias Pesadas/Complejas:** `pandas` (requerido por el screener, genera bloqueos en inicialización), Docker/Docker Compose para el despliegue del MCP, `tradingview-screener` y llamadas de red intensivas.

## 3. Separación de Fórmulas vs Dependencias
- **Fórmulas Portables:** Los cálculos de indicadores en `indicators_calc.py` y el motor en `backtest_service.py` no usan NumPy ni Pandas, operando únicamente con listas estándar de Python. Son 100% portables y extraíbles.
- **Dependencias Acopladas:** El motor de screening, el manejo de MCP (`mcp[cli]`) y la resolución asíncrona de red están fuertemente atados a Pandas y a la API remota de TradingView.

## 4. Propuesta de Implementación Ligera
- **Eliminar Pandas y dependencias pesadas:** Utilizar exclusivamente las funciones matemáticas de `indicators_calc.py`.
- **Ejecución Local de Fórmulas:** Desacoplar la lógica de *screening* para que procese internamente series de tiempo (OHLCV) obtenidas en un solo paso, en lugar de realizar iteraciones de red por cada indicador.
- **Evitar Docker para el usuario final:** Mantener un empaquetado standalone donde el servidor MCP sea un binario o script aislado en un entorno virtual liviano, cumpliendo con la regla de cero configuración (apretar "Conectar" y listo).

## 5. Priorización de Patrones (Nuevos a Implementar)
Se deberán añadir a la capa matemática (`indicators_calc.py`) las fórmulas matemáticas puras para:
- Doji
- Hammer & Shooting Star
- Bullish/Bearish Engulfing
- Morning/Evening Star
- Pin Bar
- Inside/Outside Bar
- Higher Highs / Lower Lows
- Bollinger Squeeze / Breakout (El *squeeze* ya se usa parcialmente en `fetch_bollinger_analysis` filtrando el ancho de banda "BBW").

## 6. Distribución del Análisis (Local vs Remoto)
- **Ejecución Remota (Sin pasos para el usuario):** Descarga en crudo de OHLCV (vía Yahoo Finance o proxy), obtención de feeds de noticias/sentimiento. Esto reduce la carga computacional en el cliente sin obligarlo a configurar claves de API propias.
- **Ejecución Local:** Todo el cálculo de indicadores (`indicators_calc.py`), detección de patrones de velas prioritarios, validación de divergencias, _multi-timeframe correlation_ y simulaciones de backtesting.
