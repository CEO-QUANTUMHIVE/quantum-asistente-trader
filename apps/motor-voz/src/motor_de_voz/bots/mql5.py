"""Genera el codigo MQL5 de un Expert Advisor desde una `Especificacion`.

La logica es la MISMA que `senales.py` y `backtest.py`:
- evalua al abrir una vela nueva, sobre las velas cerradas 1 y 2;
- una posicion a la vez por simbolo y numero magico;
- sale solo por SL/TP, en puntos desde el precio de entrada.

Seguridad, igual que la beta: el EA se niega a arrancar en una cuenta real
salvo que alguien cambie `InpSoloDemo` a mano, y en cualquier cuenta que no
sea la que la persona confirmo (`InpCuenta`). En el probador arranca siempre.

El EA habla con la app por archivos de texto `clave=valor` en la carpeta comun
de MT5 (Common/Files/QuantumTrader), porque el reporte HTML del probador cambia
de idioma segun el terminal:
- `<nombre>.test.txt`: resultado del probador (OnTester), o el motivo si no arranco.
- `<nombre>.estado.txt`: latido cada 5 segundos mientras esta en un grafico.
- `<nombre>.detener`: lo crea la app para que el EA se saque solo.
- `noticias.cfg`: filtro de noticias (lo escribe la app; ver `_NOTICIAS`).

Compilarlo y correrlo es de la app de escritorio (`bots-mt5.ts`).
"""

from __future__ import annotations

from string import Template

from motor_de_voz.bots.especificacion import Especificacion
from motor_de_voz.bots.sinteticos import es_sintetico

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
input bool   InpSoloDemo = $solo_demo;   // la beta solo opera en cuentas demo
input long   InpCuenta = $cuenta;        // numero de cuenta confirmado; 0 = sin restriccion
input int    InpHoraDesde = $hora_desde;  // hora del servidor desde la que abre; -1 = todo el dia
input int    InpHoraHasta = $hora_hasta;  // hora del servidor hasta la que abre (exclusiva)
input double InpMinStopSpreads = 3.0; // el stop tiene que ser al menos esto por el spread
"""
)

_GLOBALES = Template(
    """
#define QH_BASE "QuantumTrader\\\\$nombre"

CTrade trade;
datetime ultimaVela = 0;

void Anotar(const string archivo, const string texto)
{
   int f = FileOpen(QH_BASE + archivo, FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON, 0, CP_UTF8);
   if(f == INVALID_HANDLE)
   {
      PrintFormat("$nombre: no pude escribir %s (error %d)", archivo, GetLastError());
      return;
   }
   FileWriteString(f, texto);
   FileClose(f);
}
"""
)

# Filtro de noticias: el EA mira el calendario propio de MT5 (CalendarValueHistory)
# con la configuracion que la app deja en Common/Files/QuantumTrader/noticias.cfg
# (filtro-noticias.ts). Sin archivo o con activo=0, no hace nada. En el probador
# tampoco: el calendario no existe ahi. Los sinteticos de Deriv llevan la version
# vacia, porque las noticias no los mueven.
_NOTICIAS = r"""
// Filtro de noticias (calendario de MT5). Config: Common\Files\QuantumTrader\noticias.cfg
datetime nqT = 0;
string nqM = "";
bool nqC = false, nqA = false;
string NqVal(const string t, const string k)
{
 string l[];
 int n = StringSplit(t, '\n', l);
 for(int i = 0; i < n; i++)
  if(StringFind(l[i], k + "=") == 0)
  {
   string v = StringSubstr(l[i], StringLen(k) + 1);
   StringTrimRight(v);
   return(v);
  }
 return("");
}
bool NoticiaEnCurso(string &motivo, bool &cerrar)
{
 datetime ahora = TimeTradeServer();
 if(!MQLInfoInteger(MQL_TESTER) && (nqT == 0 || ahora - nqT >= 60))
 {
  nqT = ahora;
  nqM = "";
  nqC = false;
  string cfg = "";
  int f = FileOpen("QuantumTrader\\noticias.cfg", FILE_READ | FILE_TXT | FILE_ANSI | FILE_COMMON | FILE_SHARE_READ | FILE_SHARE_WRITE, 0, CP_UTF8);
  if(f != INVALID_HANDLE)
  {
   while(!FileIsEnding(f))
    cfg += FileReadString(f) + "\n";
   FileClose(f);
  }
  if(NqVal(cfg, "activo") == "1")
  {
   int an = (int)StringToInteger(NqVal(cfg, "antes")) * 60, de = (int)StringToInteger(NqVal(cfg, "despues")) * 60;
   long imp = StringToInteger(NqVal(cfg, "importancia"));
   if(imp < 1)
    imp = 3;
   string r = _Symbol;
   StringToUpper(r);
   if(StringFind(r, ".") > 0)
    r = StringSubstr(r, 0, StringFind(r, "."));
   string mon = NqVal(cfg, "monedas." + r);
   if(mon == "")
    mon = SymbolInfoString(_Symbol, SYMBOL_CURRENCY_BASE) + "," + SymbolInfoString(_Symbol, SYMBOL_CURRENCY_PROFIT);
   string m[];
   int n = StringSplit(mon, ',', m);
   for(int i = 0; i < n && nqM == ""; i++)
   {
    MqlCalendarValue v[];
    if(m[i] == "" || !CalendarValueHistory(v, ahora - de, ahora + an, NULL, m[i]))
     continue;
    for(int j = 0; j < ArraySize(v); j++)
    {
     MqlCalendarEvent e;
     if(CalendarEventById(v[j].event_id, e) && (long)e.importance >= imp)
     {
      nqM = StringFormat("noticia %s %s, %s hora del servidor", m[i], e.name, TimeToString(v[j].time));
      nqC = NqVal(cfg, "cerrar") == "1";
      break;
     }
    }
   }
  }
 }
 motivo = MQLInfoInteger(MQL_TESTER) ? "" : nqM;
 cerrar = nqC;
 return(motivo != "");
}
void CerrarPorNoticia()
{
 for(int i = PositionsTotal() - 1; i >= 0; i--)
 {
  ulong t = PositionGetTicket(i);
  if(t > 0 && PositionGetString(POSITION_SYMBOL) == _Symbol && PositionGetInteger(POSITION_MAGIC) == InpMagic)
   trade.PositionClose(t);
 }
}
// Desde OnTimer: deja <nombre>.noticias.txt para la app; el latido sigue "operando".
void RevisarNoticias()
{
 string m;
 bool c;
 if(NoticiaEnCurso(m, c))
 {
  if(c)
   CerrarPorNoticia();
  Anotar(".noticias.txt", StringFormat("pausa=si\nmotivo=%s\nsimbolo=%s\ncerrar=%s\n", m, _Symbol, c ? "si" : "no"));
  nqA = true;
 }
 else if(nqA)
 {
  Anotar(".noticias.txt", "pausa=no\nsimbolo=" + _Symbol + "\n");
  nqA = false;
 }
}
"""

_NOTICIAS_SINTETICO = r"""
// Sintetico de Deriv: las noticias no lo mueven.
bool NoticiaEnCurso(string &motivo, bool &cerrar) { motivo = ""; cerrar = false; return(false); }
void RevisarNoticias() {}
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

// Vacio si se puede operar; si no, el motivo para mostrarle a la persona.
string MotivoParaNoArrancar()
{
   if(!CuentaPermitida())
      return("la cuenta no es demo y InpSoloDemo=true");
   if(!MQLInfoInteger(MQL_TESTER) && InpCuenta != 0 && AccountInfoInteger(ACCOUNT_LOGIN) != InpCuenta)
      return(StringFormat("la cuenta abierta es %I64d y se confirmo la %I64d",
                          AccountInfoInteger(ACCOUNT_LOGIN), InpCuenta));
   double minimo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maximo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double paso = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if(InpLote < minimo || InpLote > maximo ||
      (paso > 0 && MathAbs(MathRound(InpLote / paso) * paso - InpLote) > paso / 1000.0))
      return(StringFormat("el lote %g no sirve en %s: minimo %g, maximo %g, paso %g",
                          InpLote, _Symbol, minimo, maximo, paso));
   long spread = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   if(spread > 0 && InpStopPuntos < InpMinStopSpreads * spread)
      return(StringFormat("el stop de %d puntos es menos de %g veces el spread actual (%I64d puntos): "
                          "pierde casi siempre por costo", InpStopPuntos, InpMinStopSpreads, spread));
   long distancia = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL);
   if(InpStopPuntos < distancia || InpTakeProfitPuntos < distancia)
      return(StringFormat("el broker pide SL y TP a %I64d puntos o mas en %s", distancia, _Symbol));
   return("");
}

void AnotarEstado(const string estado, const string motivo)
{
   bool habilitado = TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED) &&
                     AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) && AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
   Anotar(".estado.txt", StringFormat(
      "estado=%s\\nmotivo=%s\\ncuenta=%I64d\\nservidor=%s\\ndemo=%s\\nsimbolo=%s\\nlote=%g\\nstop_puntos=%d\\ntp_puntos=%d\\n"
      "habilitado=%s\\nposicion=%s\\n",
      estado, motivo, AccountInfoInteger(ACCOUNT_LOGIN), AccountInfoString(ACCOUNT_SERVER),
      AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO ? "si" : "no",
      _Symbol, InpLote, InpStopPuntos, InpTakeProfitPuntos, habilitado ? "si" : "no", HayPosicion() ? "si" : "no"));
}

void OnTimer()
{
   if(FileIsExist(QH_BASE + ".detener", FILE_COMMON))
   {
      ExpertRemove();
      return;
   }
   RevisarNoticias();
   AnotarEstado("operando", "");
}

double OnTester()
{
   double neta = AccountInfoDouble(ACCOUNT_BALANCE) - TesterStatistics(STAT_INITIAL_DEPOSIT);
   Anotar(".test.txt", StringFormat(
      "estado=ok\\nsimbolo=%s\\nmoneda=%s\\ndeposito=%.2f\\nganancia_neta=%.2f\\nfactor_beneficio=%.4f\\n"
      "drawdown=%.2f\\ndrawdown_pct=%.2f\\noperaciones=%d\\nganadoras=%d\\nperdedoras=%d\\nlote=%g\\n"
      "stop_puntos=%d\\ntp_puntos=%d\\n",
      _Symbol, AccountInfoString(ACCOUNT_CURRENCY), TesterStatistics(STAT_INITIAL_DEPOSIT), neta,
      TesterStatistics(STAT_PROFIT_FACTOR), TesterStatistics(STAT_EQUITY_DD),
      TesterStatistics(STAT_EQUITYDD_PERCENT), (int)TesterStatistics(STAT_TRADES),
      (int)TesterStatistics(STAT_PROFIT_TRADES), (int)TesterStatistics(STAT_LOSS_TRADES),
      InpLote, InpStopPuntos, InpTakeProfitPuntos));
   return(neta);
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

bool EnHorario(const datetime t)
{
   if(InpHoraDesde < 0 || InpHoraHasta < 0)
      return(true);
   MqlDateTime d;
   TimeToStruct(t, d);
   if(InpHoraDesde < InpHoraHasta)
      return(d.hour >= InpHoraDesde && d.hour < InpHoraHasta);
   return(d.hour >= InpHoraDesde || d.hour < InpHoraHasta);
}

void OnTick()
{
   datetime t = iTime(_Symbol, InpTemporalidad, 0);
   if(t == 0 || t == ultimaVela)
      return;
   ultimaVela = t;
   if(HayPosicion())
      return;
   // La hora de apertura de la vela nueva, en hora del servidor: la misma que
   // mira el backtest de senales.py.
   if(!EnHorario(t))
      return;
   string noticia;
   bool cerrarNoticia;
   if(NoticiaEnCurso(noticia, cerrarNoticia))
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
   string motivo = MotivoParaNoArrancar();
   if(motivo != "")
   {
      Print("$nombre: no arranca, ", motivo);
      if(MQLInfoInteger(MQL_TESTER))
         Anotar(".test.txt", "estado=error\\nmotivo=" + motivo + "\\n");
      else
         AnotarEstado("error", motivo);
      return(INIT_FAILED);
   }
   trade.SetExpertMagicNumber(InpMagic);
   // Cada simbolo acepta un tipo de ejecucion distinto; con el fijo de CTrade
   // el broker puede rechazar todas las ordenes.
   trade.SetTypeFillingBySymbol(_Symbol);
$crear
   if(!MQLInfoInteger(MQL_TESTER))
   {
      AnotarEstado("operando", "");
      EventSetTimer(5);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   if(!MQLInfoInteger(MQL_TESTER))
   {
      EventKillTimer();
      if(reason != REASON_INITFAILED)
         AnotarEstado("detenido", StringFormat("motivo de MT5: %d", reason));
   }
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

_BOLLINGER = Template(
    """input int    InpBandasPeriodo = $periodo;
input double InpBandasDesviaciones = $desviaciones;

int hBandas = INVALID_HANDLE;

// 1 compra, -1 venta, 0 nada. Vela 1 (cerrada): pincha la banda con la mecha
// y cierra adentro. Mismas bandas que iBands (desvio poblacional, cierre).
int Senal()
{
   double sup[], inf[];
   if(CopyBuffer(hBandas, 1, 1, 1, sup) != 1 || CopyBuffer(hBandas, 2, 1, 1, inf) != 1)
      return(0);
   double alto = iHigh(_Symbol, InpTemporalidad, 1);
   double bajo = iLow(_Symbol, InpTemporalidad, 1);
   double cierre = iClose(_Symbol, InpTemporalidad, 1);
   if(cierre == 0)
      return(0);
   if(bajo <= inf[0] && cierre > inf[0])
      return(1);
   if(alto >= sup[0] && cierre < sup[0])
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


def generar(e: Especificacion, solo_demo: bool = True, cuenta: int = 0) -> str:
    """El archivo .mq5 completo.

    `solo_demo=False` es solo para una estrategia que Sergio aprobo para real
    (fabrica/circuito.py); aun asi `cuenta` la ata a esa cuenta.
    """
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
            solo_demo="true" if solo_demo else "false",
            cuenta=int(cuenta),
            hora_desde=e.hora_desde,
            hora_hasta=e.hora_hasta,
        ),
        _GLOBALES.substitute(nombre=e.nombre),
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
    elif e.tipo == "bollinger_rebote":
        partes.append(_BOLLINGER.substitute(periodo=e.bollinger_periodo,
                                            desviaciones=_numero(e.bollinger_desviaciones)))
        crear = (
            "   hBandas = iBands(_Symbol, InpTemporalidad, InpBandasPeriodo, 0, InpBandasDesviaciones, PRICE_CLOSE);\n"
            + Template(_FALLO_HANDLE).substitute(h="hBandas", nombre=e.nombre)
        )
        liberar = "   if(hBandas != INVALID_HANDLE)\n      IndicatorRelease(hBandas);"
    else:
        partes.append(_RUPTURA.substitute(velas=e.ruptura_velas))
        crear = ""
        liberar = "   // sin indicadores que liberar"
    partes.append(_NOTICIAS_SINTETICO if es_sintetico(e.simbolo) else _NOTICIAS)
    # El comentario de una orden en MT5 se corta a 31 caracteres.
    partes.append(_COMUN.substitute(nombre=e.nombre, comentario=f"QH {e.nombre}"[:31]))
    partes.append(_INIT.substitute(nombre=e.nombre, crear=crear, liberar=liberar))
    return "\n".join(partes)
