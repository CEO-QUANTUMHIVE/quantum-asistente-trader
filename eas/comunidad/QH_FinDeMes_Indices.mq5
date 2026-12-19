//+------------------------------------------------------------------+
//| QH_FinDeMes_Indices.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Origen: efecto "cambio de mes" (turn of the month). Ariel (1987),
//| Lakonishok y Smidt (1988), McConnell y Xu (2008): el efecto aparece
//| en 34 de 38 indices de distintos paises. Definicion habitual: el
//| ultimo dia habil del mes y los 3 primeros del mes siguiente.
//|   - Compra cerca del cierre del ultimo dia habil del mes.
//|   - Vende cerca del cierre del 3er dia habil del mes nuevo.
//|   - Solo compras. Esta en el mercado unos 4 dias por mes.
//|
//| Diferencias con los estudios, a proposito:
//|   - El "ultimo dia habil" se calcula por calendario (lunes a viernes):
//|     un feriado de EE.UU. a fin de mes lo corre un dia. No hay
//|     calendario de feriados en MT5.
//|   - Se entra y sale a la hora InpHora:InpMinuto del servidor, no en
//|     la subasta de cierre.
//|   - Stop de emergencia en InpStopATR x ATR(14) diario.
//|   - Filtro opcional de tendencia (SMA diaria); apagado por defecto,
//|     porque los estudios no lo usan.
//|
//| HORARIO: con servidor GMT+2/+3, 22:45 = 15:45 de Nueva York.
//| Instrumentos pensados: US30, US500, US100, GER40 (con su propio
//| horario de cierre).
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Efecto cambio de mes en indices, solo compras."

#include <Trade/Trade.mqh>

input int    InpHora          = 22;    // hora del servidor para entrar y salir
input int    InpMinuto        = 45;
input int    InpVentanaMin    = 10;    // minutos despues de la hora en que todavia se actua
input int    InpDiaSalida     = 3;     // dia habil del mes nuevo en que se sale
input double InpStopATR       = 3.0;   // 0 = sin stop
input int    InpPeriodoATR    = 14;
input int    InpSMAFiltro     = 0;     // 0 = sin filtro; 200 = solo si el cierre esta sobre la SMA200
input double InpRiesgoPct     = 0.5;
input double InpLoteFijo      = 0.0;   // >0 usa este lote (obligatorio si InpStopATR = 0)
input long   InpMagic         = 26121904;
input bool   InpSoloDemo      = true;  // se niega a operar en cuenta real

CTrade   trade;
datetime ultimoDiaActuado = 0;
int hATR = INVALID_HANDLE, hSMA = INVALID_HANDLE;

bool CuentaPermitida()
{
   if(MQLInfoInteger(MQL_TESTER))
      return(true);
   if(!InpSoloDemo)
      return(true);
   return(AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
}

double NormalizarLote(double lote)
{
   double minimo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maximo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double paso   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if(paso <= 0.0)
      paso = minimo;
   lote = MathFloor(lote / paso) * paso;
   if(lote < minimo)
      return(0.0);
   return(MathMin(lote, maximo));
}

double LotePorRiesgo(double distanciaPrecio)
{
   if(InpLoteFijo > 0.0)
      return(NormalizarLote(InpLoteFijo));
   double valorTick  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE_LOSS);
   double tamanoTick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(valorTick <= 0.0 || tamanoTick <= 0.0 || distanciaPrecio <= 0.0)
      return(0.0);
   double perdidaPorLote = distanciaPrecio / tamanoTick * valorTick;
   double riesgo = AccountInfoDouble(ACCOUNT_EQUITY) * InpRiesgoPct / 100.0;
   return(NormalizarLote(riesgo / perdidaPorLote));
}

ulong MiPosicion()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol &&
         PositionGetInteger(POSITION_MAGIC) == InpMagic)
         return(ticket);
   }
   return(0);
}

// Proximo dia de lunes a viernes, sin feriados.
bool EsUltimoHabilDelMes(datetime t)
{
   MqlDateTime hoy, sig;
   TimeToStruct(t, hoy);
   datetime s = t;
   do
   {
      s += 86400;
      TimeToStruct(s, sig);
   }
   while(sig.day_of_week == 0 || sig.day_of_week == 6);
   return(sig.mon != hoy.mon);
}

// Que dia habil del mes es hoy, contando las velas D1 desde el dia 1.
int DiaHabilDelMes(datetime t)
{
   MqlDateTime s;
   TimeToStruct(t, s);
   s.day = 1;
   s.hour = 0;
   s.min = 0;
   s.sec = 0;
   datetime primero = StructToTime(s);
   int n = 0;
   for(int k = 0; k < 31; k++)
   {
      datetime d = iTime(_Symbol, PERIOD_D1, k);
      if(d == 0 || d < primero)
         break;
      n++;
   }
   return(n);
}

bool Leer(int handle, double &valor)
{
   double buf[];
   if(CopyBuffer(handle, 0, 1, 1, buf) != 1)
      return(false);
   valor = buf[0];
   return(true);
}

void OnTick()
{
   if(!CuentaPermitida())
      return;
   datetime ahora = TimeCurrent();
   MqlDateTime s;
   TimeToStruct(ahora, s);
   int minutos = s.hour * 60 + s.min;
   int objetivo = InpHora * 60 + InpMinuto;
   if(minutos < objetivo || minutos > objetivo + InpVentanaMin)
      return;
   datetime dia = iTime(_Symbol, PERIOD_D1, 0);
   if(dia == 0 || dia == ultimoDiaActuado)
      return;

   ulong ticket = MiPosicion();
   if(ticket != 0)
   {
      if(!PositionSelectByTicket(ticket))
         return;
      MqlDateTime abierta;
      TimeToStruct((datetime)PositionGetInteger(POSITION_TIME), abierta);
      bool mesNuevo = abierta.mon != s.mon;
      int dias = iBarShift(_Symbol, PERIOD_D1, (datetime)PositionGetInteger(POSITION_TIME));
      // salida normal en el dia N del mes nuevo; por las dudas, a los 8 dias igual
      if((mesNuevo && DiaHabilDelMes(ahora) >= InpDiaSalida) || dias >= 8)
      {
         if(!trade.PositionClose(ticket))
         {
            PrintFormat("FinDeMes: no pude cerrar %I64u: %u %s", ticket,
                        trade.ResultRetcode(), trade.ResultRetcodeDescription());
            return;   // se reintenta dentro de la ventana
         }
      }
      ultimoDiaActuado = dia;
      return;
   }

   if(!EsUltimoHabilDelMes(ahora))
   {
      ultimoDiaActuado = dia;
      return;
   }
   if(InpSMAFiltro > 0)
   {
      double sma;
      if(!Leer(hSMA, sma))
         return;
      if(iClose(_Symbol, PERIOD_D1, 1) <= sma)
      {
         ultimoDiaActuado = dia;
         return;
      }
   }

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double sl = 0.0, lote = 0.0;
   if(InpStopATR > 0.0)
   {
      double atr;
      if(!Leer(hATR, atr))
         return;
      sl = NormalizeDouble(ask - InpStopATR * atr, _Digits);
      lote = LotePorRiesgo(InpStopATR * atr);
   }
   else if(InpLoteFijo > 0.0)
      lote = NormalizarLote(InpLoteFijo);
   else
   {
      Print("FinDeMes: sin stop hace falta InpLoteFijo > 0; no se opera.");
      ultimoDiaActuado = dia;
      return;
   }
   if(lote <= 0.0)
   {
      PrintFormat("FinDeMes: el lote por riesgo queda bajo el minimo (riesgo %.2f%%). No se opera.", InpRiesgoPct);
      ultimoDiaActuado = dia;
      return;
   }
   if(trade.Buy(lote, _Symbol, 0.0, sl, 0.0, "Cambio de mes"))
      ultimoDiaActuado = dia;
   else
      PrintFormat("FinDeMes: compra rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("FinDeMes: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   trade.SetExpertMagicNumber(InpMagic);
   hATR = iATR(_Symbol, PERIOD_D1, InpPeriodoATR);
   if(hATR == INVALID_HANDLE)
   {
      PrintFormat("FinDeMes: no pude crear el ATR (error %d).", GetLastError());
      return(INIT_FAILED);
   }
   if(InpSMAFiltro > 0)
   {
      hSMA = iMA(_Symbol, PERIOD_D1, InpSMAFiltro, 0, MODE_SMA, PRICE_CLOSE);
      if(hSMA == INVALID_HANDLE)
      {
         PrintFormat("FinDeMes: no pude crear la SMA (error %d).", GetLastError());
         return(INIT_FAILED);
      }
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   if(hATR != INVALID_HANDLE) IndicatorRelease(hATR);
   if(hSMA != INVALID_HANDLE) IndicatorRelease(hSMA);
}
