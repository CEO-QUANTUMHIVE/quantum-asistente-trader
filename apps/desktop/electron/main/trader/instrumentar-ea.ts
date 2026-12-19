import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ErrorValidacion } from '../errores-rpc.js';

/**
 * Adapta un EA de afuera (un .mq5 cualquiera) al circuito de `bots-mt5.ts`.
 *
 * Los que arma el asistente ya hablan con la app por archivos. Uno escrito por
 * otra persona no: acá se renombran sus OnInit/OnDeinit/OnTester y se agregan
 * otros que los llaman, con la traba de cuenta demo, el latido, el pedido de
 * detenerse y el resultado del probador. La estrategia no se toca.
 */

const INPUT = /^[ \t]*input\s+(\w+)\s+(\w+)\s*=\s*([^;]+);/gm;

export interface InputEa { tipo: string; nombre: string; valor: string }

export function inputsDe(codigo: string): InputEa[] {
  return [...codigo.matchAll(INPUT)].map((m) => ({ tipo: m[1]!, nombre: m[2]!, valor: m[3]!.trim() }));
}

/** El número mágico con el que el EA marca sus operaciones, si lo declara. */
export function magicoDe(codigo: string): number | undefined {
  const input = inputsDe(codigo).find((i) => /magic/i.test(i.nombre) && /^\d+$/.test(i.valor));
  return input ? Number(input.valor) : undefined;
}

/** Mete los `#include "x.mqh"` de la misma carpeta adentro del código. */
export async function incluirLocales(ruta: string, vistos = new Set<string>()): Promise<string> {
  const datos = await readFile(ruta);
  const codigo = datos
    .toString(datos[0] === 0xff && datos[1] === 0xfe ? 'utf16le' : 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');
  const partes = codigo.split(/^[ \t]*#include[ \t]+"([^"]+)".*$/m);
  let salida = partes[0]!;
  for (let i = 1; i < partes.length; i += 2) {
    const archivo = partes[i]!;
    if (basename(archivo) !== archivo) {
      throw new ErrorValidacion(`El EA incluye "${archivo}", que está en otra carpeta. Poné todo en la misma.`);
    }
    if (!vistos.has(archivo)) {
      vistos.add(archivo);
      try {
        salida += await incluirLocales(join(dirname(ruta), archivo), vistos);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        throw new ErrorValidacion(`Al EA le falta el archivo "${archivo}". Copialo a la misma carpeta.`);
      }
    }
    salida += partes[i + 1]!;
  }
  return salida;
}

export function instrumentar(original: string, nombre: string): string {
  // Se busca sobre el código sin comentarios: una regla explicada en un
  // comentario no es una función.
  const limpio = original.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const tiene = (patron: string): boolean => new RegExp(`^[ \\t]*${patron}\\s*\\(`, 'm').test(limpio);
  if (!tiene('void\\s+OnTick')) throw new ErrorValidacion('Ese archivo no es un EA de MetaTrader 5: no tiene OnTick.');
  if (/^[ \t]*#import/m.test(limpio)) {
    throw new ErrorValidacion('El EA usa una DLL (#import). No la cargo: una DLL puede hacer cualquier cosa en la PC.');
  }
  if (tiene('void\\s+OnTimer')) throw new ErrorValidacion('El EA usa OnTimer, que es lo que usa la app para seguirlo. Todavía no se puede cargar.');
  if (magicoDe(original) === undefined) {
    throw new ErrorValidacion('El EA no tiene un input con su número mágico (por ejemplo InpMagic): sin eso no se pueden separar sus operaciones.');
  }

  let codigo = original;
  const renombrar = (funcion: string): void => {
    codigo = codigo.replace(new RegExp(`^([ \\t]*(?:int|void|double)\\s+)${funcion}(\\s*\\()`, 'm'), `$1EaOriginal_${funcion}$2`);
  };
  const initConValor = tiene('int\\s+OnInit');
  const initSinValor = tiene('void\\s+OnInit');
  const deinit = tiene('void\\s+OnDeinit');
  const tester = tiene('double\\s+OnTester');
  for (const f of ['OnInit', 'OnDeinit', 'OnTester']) renombrar(f);

  const inputs = inputsDe(original);
  const magico = inputs.find((i) => /magic/i.test(i.nombre))!.nombre;
  const propios = new Set(inputs.map((i) => i.nombre));
  // El probador reusa parámetros de corridas viejas: cada input se compara con
  // el valor del código, del tipo que sea.
  const controles = inputs
    .filter((i) => i.nombre !== 'InpCuenta')
    .map((i) => `   if(${i.nombre} != (${i.valor})) distintos += "${i.nombre} ";`);

  return `${codigo.trimEnd()}

//--- Agregado por Quantum Trader: traba de cuenta, latido y resultados ---
${propios.has('InpCuenta') ? '' : 'input long InpCuenta = 0;        // numero de cuenta confirmado; 0 = sin restriccion\n'}${propios.has('InpSoloDemo') ? '' : 'input bool InpSoloDemo = true;\n'}#define QT_BASE "QuantumTrader\\\\${nombre}"

void QT_Anotar(const string archivo, const string texto)
{
   int f = FileOpen(QT_BASE + archivo, FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON, 0, CP_UTF8);
   if(f == INVALID_HANDLE)
   {
      PrintFormat("${nombre}: no pude escribir %s (error %d)", archivo, GetLastError());
      return;
   }
   FileWriteString(f, texto);
   FileClose(f);
}

bool QT_HayPosicion()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) != 0 && PositionGetInteger(POSITION_MAGIC) == (long)${magico})
         return(true);
   return(false);
}

string QT_MotivoParaNoArrancar()
{
   if(!MQLInfoInteger(MQL_TESTER))
   {
      if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
         return("la cuenta no es demo");
      if(InpCuenta == 0 || AccountInfoInteger(ACCOUNT_LOGIN) != InpCuenta)
         return(StringFormat("la cuenta abierta es %I64d y se confirmo la %I64d", AccountInfoInteger(ACCOUNT_LOGIN), InpCuenta));
   }
   string distintos = "";
${controles.join('\n')}
   if(distintos != "")
      return("MetaTrader uso otros parametros en: " + distintos);
   return("");
}

void QT_AnotarEstado(const string estado, const string motivo)
{
   bool habilitado = TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED) &&
                     AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) && AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
   QT_Anotar(".estado.txt", StringFormat(
      "estado=%s\\nmotivo=%s\\ncuenta=%I64d\\nservidor=%s\\ndemo=%s\\nsimbolo=%s\\nhabilitado=%s\\nposicion=%s\\n",
      estado, motivo, AccountInfoInteger(ACCOUNT_LOGIN), AccountInfoString(ACCOUNT_SERVER),
      AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO ? "si" : "no",
      _Symbol, habilitado ? "si" : "no", QT_HayPosicion() ? "si" : "no"));
}

int OnInit()
{
   string motivo = QT_MotivoParaNoArrancar();
   int resultado = INIT_FAILED;
   if(motivo == "")
   {
${initConValor ? '      resultado = EaOriginal_OnInit();' : `${initSinValor ? '      EaOriginal_OnInit();\n' : ''}      resultado = INIT_SUCCEEDED;`}
      if(resultado != INIT_SUCCEEDED)
         motivo = "el EA rechazo sus parametros, mira la pestana Expertos";
   }
   if(motivo != "")
   {
      Print("${nombre}: no arranca, ", motivo);
      if(MQLInfoInteger(MQL_TESTER))
         QT_Anotar(".test.txt", "estado=error\\nmotivo=" + motivo + "\\n");
      else
         QT_AnotarEstado("error", motivo);
      return(resultado == INIT_SUCCEEDED ? INIT_FAILED : resultado);
   }
   if(!MQLInfoInteger(MQL_TESTER))
   {
      QT_AnotarEstado("operando", "");
      EventSetTimer(5);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
${deinit ? '   EaOriginal_OnDeinit(reason);\n' : ''}   if(MQLInfoInteger(MQL_TESTER))
      return;
   EventKillTimer();
   if(reason != REASON_INITFAILED)
      QT_AnotarEstado("detenido", StringFormat("motivo de MT5: %d", reason));
}

void OnTimer()
{
   if(FileIsExist(QT_BASE + ".detener", FILE_COMMON))
   {
      ExpertRemove();
      return;
   }
   QT_AnotarEstado("operando", "");
}

double OnTester()
{
   double neta = AccountInfoDouble(ACCOUNT_BALANCE) - TesterStatistics(STAT_INITIAL_DEPOSIT);
   QT_Anotar(".test.txt", StringFormat(
      "estado=ok\\nsimbolo=%s\\nmoneda=%s\\ndeposito=%.2f\\nganancia_neta=%.2f\\nfactor_beneficio=%.4f\\n"
      "drawdown=%.2f\\ndrawdown_pct=%.2f\\noperaciones=%d\\nganadoras=%d\\nperdedoras=%d\\n",
      _Symbol, AccountInfoString(ACCOUNT_CURRENCY), TesterStatistics(STAT_INITIAL_DEPOSIT), neta,
      TesterStatistics(STAT_PROFIT_FACTOR), TesterStatistics(STAT_EQUITY_DD),
      TesterStatistics(STAT_EQUITYDD_PERCENT), (int)TesterStatistics(STAT_TRADES),
      (int)TesterStatistics(STAT_PROFIT_TRADES), (int)TesterStatistics(STAT_LOSS_TRADES)));
   return(${tester ? 'EaOriginal_OnTester()' : 'neta'});
}
`;
}
