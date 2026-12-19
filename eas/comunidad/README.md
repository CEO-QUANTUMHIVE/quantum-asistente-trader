# EAs de estrategias de la comunidad

La estrategia propia de Sergio está aparte: `eas/QH_Bollinger_Apertura.mq5`.

Por qué se eligieron y qué evidencia tienen está en
[docs/investigacion/estrategias-mt5-comunidades.md](../../docs/investigacion/estrategias-mt5-comunidades.md).

| EA | Símbolos | Temporalidad | Magic |
| --- | --- | --- | --- |
| `QH_UltimaMediaHora.mq5` (intradía) | US30, US500 | M1 | 26121905 |
| `QH_FadeGap.mq5` (intradía) | US30, US500 | M1 | 26121906 |
| `QH_RSI2_Indices.mq5` | US30, US500, US100 | D1 | 26121901 |
| `QH_FinDeMes_Indices.mq5` | US30, US500, US100, GER40 | D1 + hora del servidor | 26121904 |
| `QH_MomentoIntradia_Ruido.mq5` | US500, US30 | M30 (fijo en el código) | 26121903 |
| `QH_Tendencia_Donchian.mq5` (fuera del top de índices) | FX mayores, o US30 | D1 | 26121902 |

- **Solo demo por defecto.** Con `InpSoloDemo = true` el EA no arranca en una
  cuenta real. En el probador corre siempre.
- **Están escritos en la nube y no se compilaron.** Copialos a
  `MQL5\Experts\` y compilalos en MetaEditor antes de cualquier otra cosa.
- **El lote se calcula por riesgo** (`InpRiesgoPct`) o por objetivo de
  volatilidad. Si sale por debajo del mínimo del símbolo, el EA **no opera** y
  deja el motivo en el diario, en vez de subir al mínimo.
- **No son configuración para el usuario final.** Son material de prueba para
  el probador de MT5.

- `QH_Comun.mqh` lo usan `QH_UltimaMediaHora` y `QH_FadeGap`: copialo a la
  misma carpeta. Los intradía necesitan historial M1 y la hora de NY en hora
  del servidor (`InpAperturaHora`).
