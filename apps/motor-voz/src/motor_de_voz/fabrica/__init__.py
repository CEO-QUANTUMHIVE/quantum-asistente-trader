"""Fabrica de estrategias: proponer, filtrar con datos no vistos y subir de a un escalon.

El circuito (pedido de Sergio, 20/12/2026):

    propuesta -> backtest (vistos + no vistos) -> probador de MT5 -> sombra -> demo
              -> esperando el ok de Sergio -> real

- Las propuestas salen de la IA (`proponer.py`, Groq) o de un resumen de una
  estrategia de un trader de YouTube (`resumenes.py`). Las dos pasan por lo mismo.
- El filtro (`evaluacion.py`) corre la estrategia con costos sobre velas. La IA
  solo ve los resultados del tramo de entrenamiento; el tramo final no lo ve
  nunca, y se lo juzga con la correccion por cantidad de pruebas.
- Sombra y demo se suben solas si los numeros acompanan (`circuito.py`). Real,
  nunca solo: queda esperando el ok de Sergio. Bajar es automatico.
- El orquestador (`orquestador.py`) dice que EA va en que cuenta y con que
  limites, para varios activos y horarios a la vez.

Nada de este paquete habla con MT5 ni importa livekit, salvo `herramientas.py`.
"""
