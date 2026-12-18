"""Bots: de una estrategia simple a un EA de MetaTrader 5 y su backtest.

Tres piezas que comparten UNA definicion de la estrategia (`Especificacion`):

- `senales.py`: cuando hay senal de compra o venta, vela por vela.
- `backtest.py`: corre esas senales sobre velas historicas y mide.
- `mql5.py`: genera el codigo del Expert Advisor con la MISMA logica.

Lo que corre en la PC y no aca: copiar el .mq5 a MQL5/Experts, compilarlo con
MetaEditor, correrlo en el probador de estrategias de MT5 o en una cuenta
demo. Este backtest es una aproximacion para decidir rapido; el de MT5 manda.

No importa livekit: se prueba sin nada real.
"""
