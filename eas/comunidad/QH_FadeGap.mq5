//+------------------------------------------------------------------+
//| QH_FadeGap.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| EVIDENCIA DEBIL: es la de menos respaldo de las intradia. El estudio
//| publico mas citado (mypivots, futuros ES, 528 dias) mide que el gap se
//| llena el 76% de las veces, pero sin stops y sin periodo fuera de muestra,
//| y neto de costos solo un subgrupo quedaba positivo. Esta para medirla
//| en el probador, no porque se sepa que funciona.
//|
//| Reglas:
//|   - Gap = apertura de NY (9:30) contra el cierre de ayer (16:00 NY).
//|   - Si InpGapMinPct <= |gap| <= InpGapMaxPct, se opera en contra del gap
//|     a la apertura (gap arriba: venta; gap abajo: compra).
//|   - Objetivo: el cierre de ayer (gap lleno).
//|   - Stop: InpStopGaps veces el tamano del gap, del otro lado.
//|   - Si no llego a nada en InpMinutosMax, se cierra.
//|   - Una operacion por dia como maximo.
//|
//| Con un CFD que cotiza casi 24 h no hay "gap" en el grafico: lo que se
//| mide es lo que se movio el indice entre el cierre y la apertura de NY.
//| HORARIO en hora del SERVIDOR: con servidor GMT+2/+3, 16:30 = 9:30 NY.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Fade del gap de apertura de NY en indices."

#include <Trade/Trade.mqh>

input int    InpAperturaHora    = 16;    // hora del servidor = 9:30 NY
input int    InpAperturaMinuto  = 30;
input int    InpDuracionMinutos = 390;
input int    InpMinutosEntrada  = 3;     // ventana para entrar despues de la apertura
input double InpGapMinPct       = 0.15;
input double InpGapMaxPct       = 0.60;  // gaps grandes suelen traer noticias: no se pelean
input double InpStopGaps        = 1.0;
input int    InpMinutosMax      = 120;
input double InpRiesgoPct       = 0.5;
input int    InpSpreadMaxPuntos = 0;     // 0 = sin filtro; ajustalo al spread normal del broker
input long   InpMagic           = 26121906;
input bool   InpSoloDemo        = true;  // se niega a operar en cuenta real

#include "QH_Comun.mqh"

CTrade   trade;
datetime diaOperado = 0;

void OnTick()
{
   if(!CuentaPermitida())
      return;
   datetime ahora = TimeCurrent();
   datetime hoy = Medianoche(ahora);
   datetime apertura = AperturaDe(hoy);
   datetime cierreSesion = apertura + InpDuracionMinutos * 60;

   ulong ticket = MiPosicion();
   if(ticket != 0)
   {
      if(!PositionSelectByTicket(ticket))
         return;
      datetime abierta = (datetime)PositionGetInteger(POSITION_TIME);
      if(ahora >= abierta + InpMinutosMax * 60 || ahora >= cierreSesion - 5 * 60 || ahora < apertura)
         if(!trade.PositionClose(ticket))
            PrintFormat("FadeGap: no pude cerrar %I64u: %u %s", ticket,
                        trade.ResultRetcode(), trade.ResultRetcodeDescription());
      return;
   }
   if(diaOperado == hoy || ahora < apertura || ahora > apertura + InpMinutosEntrada * 60)
      return;
   diaOperado = hoy;

   double cierreAyer = CierreSesionAnterior(hoy);
   int shift = iBarShift(_Symbol, PERIOD_M1, apertura, true);
   if(cierreAyer <= 0.0 || shift < 0)
   {
      Print("FadeGap: falta historial M1 del cierre de ayer o de la apertura. Hoy no se opera.");
      return;
   }
   double abre = iOpen(_Symbol, PERIOD_M1, shift);
   double gap = abre / cierreAyer - 1.0;
   double gapPct = MathAbs(gap) * 100.0;
   if(gapPct < InpGapMinPct || gapPct > InpGapMaxPct)
      return;
   if(!SpreadAceptable())
      return;

   bool compra = gap < 0;   // en contra del gap
   double precio = compra ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double tamano = MathAbs(abre - cierreAyer);
   double distanciaStop = tamano * InpStopGaps;
   double tp = cierreAyer;
   // Si el precio ya lleno el gap antes de entrar, no queda nada que buscar.
   if((compra && precio >= tp) || (!compra && precio <= tp))
      return;
   double lote = LotePorRiesgo(distanciaStop);
   if(lote <= 0.0)
   {
      PrintFormat("FadeGap: el lote por riesgo queda bajo el minimo (riesgo %.2f%%). No se opera.", InpRiesgoPct);
      return;
   }
   double sl = compra ? precio - distanciaStop : precio + distanciaStop;
   bool ok = compra
             ? trade.Buy(lote, _Symbol, 0.0, NormalizeDouble(sl, _Digits), NormalizeDouble(tp, _Digits), "Fade gap")
             : trade.Sell(lote, _Symbol, 0.0, NormalizeDouble(sl, _Digits), NormalizeDouble(tp, _Digits), "Fade gap");
   if(!ok)
      PrintFormat("FadeGap: orden rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("FadeGap: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   if(InpAperturaHora * 60 + InpAperturaMinuto + InpDuracionMinutos >= 24 * 60 || InpGapMinPct >= InpGapMaxPct)
   {
      Print("FadeGap: parametros invalidos (sesion pasada de medianoche o gap minimo >= maximo).");
      return(INIT_PARAMETERS_INCORRECT);
   }
   trade.SetExpertMagicNumber(InpMagic);
   return(INIT_SUCCEEDED);
}
