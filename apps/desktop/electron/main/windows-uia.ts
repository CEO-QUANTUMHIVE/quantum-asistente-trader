import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const ejecutarArchivo = promisify(execFile);

export interface ControlWindows {
  nombre: string;
  tipo: string;
  automatizacionId: string;
  habilitado: boolean;
  valor?: string;
  rectangulo?: { x: number; y: number; ancho: number; alto: number };
}

export interface InspeccionWindows {
  ventana: string;
  controles: ControlWindows[];
  truncado: boolean;
}

const SCRIPT_INSPECCION = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class QHForegroundWindow {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
}
'@

$root = [System.Windows.Automation.AutomationElement]::RootElement
$preferida = [string]$env:QH_TARGET_WINDOW
$preferida = $preferida.Trim()
$ventana = $null

if ($preferida) {
  $ventanas = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition
  )
  foreach ($candidata in $ventanas) {
    try {
      if ($candidata.Current.Name -and $candidata.Current.Name.IndexOf($preferida, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        $ventana = $candidata
        break
      }
    } catch {}
  }
}

if (-not $ventana) {
  $handle = [QHForegroundWindow]::GetForegroundWindow()
  if ($handle -ne [IntPtr]::Zero) {
    $ventana = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
  }
}

if (-not $ventana) { throw 'No se encontro una ventana para inspeccionar.' }

$resultado = [System.Collections.Generic.List[object]]::new()
$nodos = $ventana.FindAll(
  [System.Windows.Automation.TreeScope]::Descendants,
  [System.Windows.Automation.Condition]::TrueCondition
)
$maximo = [Math]::Min($nodos.Count, 200)

for ($i = 0; $i -lt $maximo; $i++) {
  $nodo = $nodos.Item($i)
  try {
    $actual = $nodo.Current
    $nombre = [string]$actual.Name
    $id = [string]$actual.AutomationId
    $tipo = ([string]$actual.ControlType.ProgrammaticName) -replace '^ControlType\.', ''
    if (-not $nombre -and -not $id) { continue }

    $valor = $null
    if ($actual.IsPassword) {
      $valor = '<protegido>'
    } else {
      $patron = $null
      if ($nodo.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$patron)) {
        $valor = [string]$patron.Current.Value
        if ($valor.Length -gt 300) { $valor = $valor.Substring(0, 300) }
      }
    }

    $r = $actual.BoundingRectangle
    $resultado.Add([pscustomobject]@{
      nombre = $nombre
      tipo = $tipo
      automatizacionId = $id
      habilitado = [bool]$actual.IsEnabled
      valor = $valor
      rectangulo = [pscustomobject]@{
        x = [Math]::Round($r.X)
        y = [Math]::Round($r.Y)
        ancho = [Math]::Round($r.Width)
        alto = [Math]::Round($r.Height)
      }
    })
  } catch {}
}

[pscustomobject]@{
  ventana = [string]$ventana.Current.Name
  controles = $resultado
  truncado = $nodos.Count -gt $maximo
} | ConvertTo-Json -Depth 6 -Compress
`;

export class InspectorWindows {
  async inspeccionar(tituloPreferido?: string | null): Promise<InspeccionWindows> {
    const comando = Buffer.from(SCRIPT_INSPECCION, 'utf16le').toString('base64');
    const { stdout } = await ejecutarArchivo(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', comando],
      {
        windowsHide: true,
        timeout: 12_000,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          ...process.env,
          QH_TARGET_WINDOW: (tituloPreferido ?? '').slice(0, 200),
        },
      },
    );

    const texto = stdout.trim();
    if (!texto) throw new Error('Windows no devolvio informacion accesible de la ventana.');
    return JSON.parse(texto) as InspeccionWindows;
  }
}
