//+------------------------------------------------------------------+
//| QH_Comun.mqh - funciones compartidas por los EAs intradia.
//| Cada EA declara antes del #include: InpSoloDemo, InpRiesgoPct,
//| InpMagic, InpSpreadMaxPuntos, InpAperturaHora, InpAperturaMinuto,
//| InpDuracionMinutos. Copialo a la misma carpeta que los EAs.
//+------------------------------------------------------------------+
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
      return(0.0);   // no se fuerza el minimo: arriesgaria mas de lo pedido
   return(MathMin(lote, maximo));
}

double LotePorRiesgo(double distanciaPrecio)
{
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

// En intradia el spread se come la ventaja: con el spread de ahora por encima
// del maximo no se entra (las salidas no se frenan nunca).
bool SpreadAceptable()
{
   long spread = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   if(InpSpreadMaxPuntos > 0 && spread > InpSpreadMaxPuntos)
   {
      PrintFormat("%s: spread %d puntos > maximo %d. No se entra.", _Symbol, spread, InpSpreadMaxPuntos);
      return(false);
   }
   return(true);
}

datetime Medianoche(datetime t)
{
   MqlDateTime s;
   TimeToStruct(t, s);
   s.hour = 0;
   s.min = 0;
   s.sec = 0;
   return(StructToTime(s));
}

datetime AperturaDe(datetime medianoche)
{
   return(medianoche + InpAperturaHora * 3600 + InpAperturaMinuto * 60);
}

// Cierre de la vela M1 que empieza en `t`; si falta (hueco), la ultima antes.
double CierreA(datetime t)
{
   int shift = iBarShift(_Symbol, PERIOD_M1, t, false);
   if(shift < 0)
      return(0.0);
   if(iTime(_Symbol, PERIOD_M1, shift) < t - 600)
      return(0.0);   // mas de 10 minutos de hueco: el dato no sirve
   return(iClose(_Symbol, PERIOD_M1, shift));
}

// Cierre de la sesion anterior a `hoy` (busca hasta 5 dias para atras).
double CierreSesionAnterior(datetime hoy)
{
   for(int d = 1; d <= 5; d++)
   {
      datetime dia = hoy - d * 86400;
      MqlDateTime s;
      TimeToStruct(dia, s);
      if(s.day_of_week == 0 || s.day_of_week == 6)
         continue;
      double c = CierreA(AperturaDe(dia) + InpDuracionMinutos * 60 - 60);
      if(c > 0.0)
         return(c);
   }
   return(0.0);
}
