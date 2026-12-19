//+------------------------------------------------------------------+
//| QH_UltimaMediaHora.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Origen: Gao, Han, Li y Zhou, "Market intraday momentum", Journal of
//| Financial Economics 129(2), 2018. SPY 1993-2013: el retorno de la
//| primera media hora (desde el cierre de ayer hasta las 10:00 NY) predice
//| el de la ultima media hora. Estudios posteriores lo encuentran en bonos,
//| materias primas y divisas (1974-2020).
//|   - Senal: retorno del cierre de ayer (16:00 NY) a las 10:00 NY.
//|   - Entrada a las 15:30 NY en la direccion de esa senal.
//|   - Salida a las 16:00 NY (aca: InpMinutosAntesCierre antes).
//|   - Una operacion por dia como maximo.
//|
//| Diferencias con el paper, a proposito:
//|   - CFD de indice (US30 por defecto) en vez del ETF; el paper no
//|     descuenta costos y la ventaja por operacion es chica: por eso el
//|     filtro de spread y el umbral minimo de senal (InpUmbralPct).
//|   - Stop de emergencia en InpStopPct del precio.
//|
//| HORARIO en hora del SERVIDOR: con servidor GMT+2/+3, 16:30 = 9:30 NY.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Momentum de la ultima media hora (Gao et al. 2018)."

#include <Trade/Trade.mqh>

input int    InpAperturaHora       = 16;    // hora del servidor = 9:30 NY
input int    InpAperturaMinuto     = 30;
input int    InpDuracionMinutos    = 390;
input int    InpMinutosAntesCierre = 2;     // sale este tiempo antes del cierre
input double InpUmbralPct          = 0.0;   // |senal| minima en %, 0 = como el paper
input double InpStopPct            = 0.5;   // stop de emergencia, % del precio
input double InpRiesgoPct          = 0.5;
input int    InpSpreadMaxPuntos    = 0;     // 0 = sin filtro; ajustalo al spread normal del broker
input long   InpMagic              = 26121905;
input bool   InpSoloDemo           = true;  // se niega a operar en cuenta real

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
   datetime cierre = apertura + InpDuracionMinutos * 60;
   datetime entrada = cierre - 30 * 60;

   ulong ticket = MiPosicion();
   if(ticket != 0)
   {
      if(ahora >= cierre - InpMinutosAntesCierre * 60 || ahora < entrada)
         if(!trade.PositionClose(ticket))
            PrintFormat("UltimaMedia: no pude cerrar %I64u: %u %s", ticket,
                        trade.ResultRetcode(), trade.ResultRetcodeDescription());
      return;
   }
   if(diaOperado == hoy || ahora < entrada || ahora > entrada + 5 * 60)
      return;

   double cierreAyer = CierreSesionAnterior(hoy);
   double a10 = CierreA(apertura + 29 * 60);   // vela M1 de las 9:59 NY: cierra a las 10:00
   if(cierreAyer <= 0.0 || a10 <= 0.0)
   {
      PrintFormat("UltimaMedia: falta historial M1 (cierre de ayer %.2f, 10:00 %.2f). Hoy no se opera.", cierreAyer, a10);
      diaOperado = hoy;
      return;
   }
   double senal = a10 / cierreAyer - 1.0;
   diaOperado = hoy;   // una sola oportunidad por dia, se opere o no
   if(MathAbs(senal) * 100.0 < InpUmbralPct || senal == 0.0)
      return;
   if(!SpreadAceptable())
      return;

   double precio = senal > 0 ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double distancia = precio * InpStopPct / 100.0;
   double lote = LotePorRiesgo(distancia);
   if(lote <= 0.0)
   {
      PrintFormat("UltimaMedia: el lote por riesgo queda bajo el minimo (riesgo %.2f%%). No se opera.", InpRiesgoPct);
      return;
   }
   bool ok = senal > 0
             ? trade.Buy(lote, _Symbol, 0.0, NormalizeDouble(precio - distancia, _Digits), 0.0, "Ultima media hora")
             : trade.Sell(lote, _Symbol, 0.0, NormalizeDouble(precio + distancia, _Digits), 0.0, "Ultima media hora");
   if(!ok)
      PrintFormat("UltimaMedia: orden rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("UltimaMedia: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   if(InpAperturaHora * 60 + InpAperturaMinuto + InpDuracionMinutos >= 24 * 60)
   {
      Print("UltimaMedia: la sesion tiene que terminar antes de medianoche (hora del servidor).");
      return(INIT_PARAMETERS_INCORRECT);
   }
   trade.SetExpertMagicNumber(InpMagic);
   return(INIT_SUCCEEDED);
}
