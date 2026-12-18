"""Genera el codigo MQL5 de un Expert Advisor desde una `Especificacion`.

La logica es la MISMA que `senales.py` y `backtest.py`:
- evalua al abrir una vela nueva, sobre las velas cerradas 1 y 2;
- una posicion a la vez por simbolo y numero magico;
- sale solo por SL/TP, en puntos desde el precio de entrada.

Seguridad, igual que la beta: el EA se niega a arrancar en una cuenta real
salvo que alguien cambie `InpSoloDemo` a mano. En el probador de estrategias
arranca siempre.

Lo que NO pasa aca: compilar. No hay MetaEditor fuera de Windows; los tests
revisan la estructura del codigo. Compilarlo y correrlo es trabajo de la PC.
"""

from __future__ import annotations

from string import Template

from motor_de_voz.bots.especificacion import Especificacion

_CABECERA = Template(
    """//+------------------------------------------------------------------+
//| $nombre.mq5
//| Generado por Quantum Asistente Trader. NO es consejo financiero.
//| $descripcion
//| Probalo primero en el probador de estrategias y en una cuenta demo.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "$descripcion"

#include <Trade/Trade.mqh>

input ENUM_TIMEFRAMES InpTemporalidad = $periodo;
input double InpLote = $lote;
input int    InpStopPuntos = $stop;
input int    InpTakeProfitPuntos = $tp;
input bool   InpPermitirCompras = $compras;
input bool   InpPermitirVentas = $ventas;
input long   InpMagic = $magic;
input bool   InpSoloDemo = true;   // la beta solo opera en cuentas demo
"""
)

_GLOBALES = """
CTrade trade;
datetime ultimaVela = 0;
"""

# Orden del archivo: todo se declara antes de usarse (MQL5 no acepta una
# variable global usada antes de su declaracion): cabecera, globales,
# estrategia (Senal), funciones comunes + OnTick, y al final OnInit/OnDeinit.
_COMUN = Template(
    """
bool HayPosicion()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol &&
         PositionGetInteger(POSITION_MAGIC) == InpMagic)
         return(true);
   }
   return(false);
}

bool CuentaPermitida()
{
   if(MQLInfoInteger(MQL_TESTER))
      return(true);
   if(!InpSoloDemo)
      return(true);
   return(AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
}

void Abrir(bool compra)
{
   double punto = SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   int digitos = (int)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS);
   double precio = compra ? SymbolInfoDouble(_Symbol, SYMBOL_ASK)
                          : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double sl = compra ? precio - InpStopPuntos * punto : precio + InpStopPuntos * punto;
   double tp = compra ? precio + InpTakeProfitPuntos * punto : precio - InpTakeProfitPuntos * punto;
   sl = NormalizeDouble(sl, digitos);
   tp = NormalizeDouble(tp, digitos);
   bool enviada = compra ? trade.Buy(InpLote, _Symbol, 0.0, sl, tp, "$comentario")
                         : trade.Sell(InpLote, _Symbol, 0.0, sl, tp, "$comentario");
   if(!enviada || (trade.ResultRetcode() != TRADE_RETCODE_DONE &&
                   trade.ResultRetcode() != TRADE_RETCODE_PLACED))
      PrintFormat("$nombre: orden rechazada, retcode=%u %s",
                  trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

void OnTick()
{
   datetime t = iTime(_Symbol, InpTemporalidad, 0);
   if(t == 0 || t == ultimaVela)
      return;
   ultimaVela = t;
   if(HayPosicion())
      return;
   int s = Senal();
   if(s == 1 && InpPermitirCompras)
      Abrir(true);
   else if(s == -1 && InpPermitirVentas)
      Abrir(false);
}
"""
)

_INIT = Template(
    """
int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("$nombre: la cuenta no es demo y InpSoloDemo=true. No se opera.");
      return(INIT_FAILED);
   }
   trade.SetExpertMagicNumber(InpMagic);
$crear
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
$liberar
}
"""
)

_CRUCE = Template(
    """input int InpMediaRapida = $rapida;
input int InpMediaLenta = $lenta;

int hRapida = INVALID_HANDLE;
int hLenta = INVALID_HANDLE;

// 1 compra, -1 venta, 0 nada. Velas cerradas: [0] = vela 1, [1] = vela 2.
int Senal()
{
   double r[], l[];
   ArraySetAsSeries(r, true);
   ArraySetAsSeries(l, true);
   if(CopyBuffer(hRapida, 0, 1, 2, r) != 2 || CopyBuffer(hLenta, 0, 1, 2, l) != 2)
      return(0);
   if(r[1] <= l[1] && r[0] > l[0])
      return(1);
   if(r[1] >= l[1] && r[0] < l[0])
      return(-1);
   return(0);
}
"""
)

_RSI = Template(
    """input int    InpRsiPeriodo = $periodo;
input double InpRsiSobreventa = $sobreventa;
input double InpRsiSobrecompra = $sobrecompra;

int hRsi = INVALID_HANDLE;

// 1 compra, -1 venta, 0 nada. Velas cerradas: [0] = vela 1, [1] = vela 2.
int Senal()
{
   double v[];
   ArraySetAsSeries(v, true);
   if(CopyBuffer(hRsi, 0, 1, 2, v) != 2)
      return(0);
   if(v[1] < InpRsiSobreventa && v[0] >= InpRsiSobreventa)
      return(1);
   if(v[1] > InpRsiSobrecompra && v[0] <= InpRsiSobrecompra)
      return(-1);
   return(0);
}
"""
)

_RUPTURA = Template(
    """input int InpVelasRuptura = $velas;

// 1 compra, -1 venta, 0 nada. Cierre de la vela 1 contra el rango de las
// InpVelasRuptura velas anteriores (de la 2 en adelante).
int Senal()
{
   double cierre = iClose(_Symbol, InpTemporalidad, 1);
   int iMax = iHighest(_Symbol, InpTemporalidad, MODE_HIGH, InpVelasRuptura, 2);
   int iMin = iLowest(_Symbol, InpTemporalidad, MODE_LOW, InpVelasRuptura, 2);
   if(cierre == 0 || iMax < 0 || iMin < 0)
      return(0);
   if(cierre > iHigh(_Symbol, InpTemporalidad, iMax))
      return(1);
   if(cierre < iLow(_Symbol, InpTemporalidad, iMin))
      return(-1);
   return(0);
}
"""
)

_FALLO_HANDLE = """   if($h == INVALID_HANDLE)
   {
      PrintFormat("$nombre: no se pudo crear el indicador (error %d)", GetLastError());
      return(INIT_FAILED);
   }"""


def _numero(valor: float) -> str:
    texto = f"{valor:.8f}".rstrip("0")
    return texto + "0" if texto.endswith(".") else texto


def generar(e: Especificacion) -> str:
    """El archivo .mq5 completo."""
    descripcion = e.describir().replace('"', "'")
    partes = [
        _CABECERA.substitute(
            nombre=e.nombre,
            descripcion=descripcion,
            periodo=e.periodo_mql5,
            lote=_numero(e.lote),
            stop=e.stop_puntos,
            tp=e.tp_puntos,
            compras="true" if e.lado in ("compra", "ambos") else "false",
            ventas="true" if e.lado in ("venta", "ambos") else "false",
            magic=e.magic,
        ),
        _GLOBALES,
    ]
    if e.tipo == "cruce_medias":
        modo = "MODE_EMA" if e.tipo_media == "ema" else "MODE_SMA"
        partes.append(_CRUCE.substitute(rapida=e.media_rapida, lenta=e.media_lenta))
        crear = (
            f"   hRapida = iMA(_Symbol, InpTemporalidad, InpMediaRapida, 0, {modo}, PRICE_CLOSE);\n"
            f"   hLenta = iMA(_Symbol, InpTemporalidad, InpMediaLenta, 0, {modo}, PRICE_CLOSE);\n"
            + Template(_FALLO_HANDLE).substitute(h="hRapida", nombre=e.nombre)
            + "\n"
            + Template(_FALLO_HANDLE).substitute(h="hLenta", nombre=e.nombre)
        )
        liberar = (
            "   if(hRapida != INVALID_HANDLE)\n      IndicatorRelease(hRapida);\n"
            "   if(hLenta != INVALID_HANDLE)\n      IndicatorRelease(hLenta);"
        )
    elif e.tipo == "rsi":
        partes.append(
            _RSI.substitute(
                periodo=e.rsi_periodo,
                sobreventa=_numero(e.rsi_sobreventa),
                sobrecompra=_numero(e.rsi_sobrecompra),
            )
        )
        crear = "   hRsi = iRSI(_Symbol, InpTemporalidad, InpRsiPeriodo, PRICE_CLOSE);\n" + Template(
            _FALLO_HANDLE
        ).substitute(h="hRsi", nombre=e.nombre)
        liberar = "   if(hRsi != INVALID_HANDLE)\n      IndicatorRelease(hRsi);"
    else:
        partes.append(_RUPTURA.substitute(velas=e.ruptura_velas))
        crear = ""
        liberar = "   // sin indicadores que liberar"
    # El comentario de una orden en MT5 se corta a 31 caracteres.
    partes.append(_COMUN.substitute(nombre=e.nombre, comentario=f"QH {e.nombre}"[:31]))
    partes.append(_INIT.substitute(nombre=e.nombre, crear=crear, liberar=liberar))
    return "\n".join(partes)
