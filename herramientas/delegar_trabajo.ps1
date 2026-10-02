<#
.SYNOPSIS
    Deja un trabajo del Trader en la cola durable de su CEO departamental.

.DESCRIPTION
    Registra objetivo, resultado esperado y peso. No elige Alibaba, Azure ni
    otro proveedor: el router del CEO selecciona workers por capacidad, salud
    y costo cuando el trabajo sea reclamado.

.EXAMPLE
    .\herramientas\delegar_trabajo.ps1 `
      -Titulo "Agregar alerta RSI" `
      -Objetivo "Implementar alertas configurables" `
      -Resultado "Rama con pruebas enfocadas aprobadas" `
      -Tipo pesado
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$Titulo,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$Objetivo,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$Resultado,

    [ValidateSet("liviano", "pesado", "pruebas")]
    [string]$Tipo = "liviano",

    [switch]$SoloVistaPrevia
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$raizFederacion = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$delegador = Join-Path $raizFederacion "quantumcore-limpio\herramientas\delegar.py"
if (-not (Test-Path -LiteralPath $delegador -PathType Leaf)) {
    throw "No se encontro QuantumCore en [$raizFederacion]."
}

$argumentos = @(
    $delegador,
    "asistente-trader",
    $Titulo,
    "--objetivo", $Objetivo,
    "--resultado", $Resultado,
    "--tipo", $Tipo
)

if ($SoloVistaPrevia) {
    Write-Output "Vista previa: se delegaria [${Titulo}] al carril [${Tipo}] de asistente-trader."
    return
}

& python @argumentos
if ($LASTEXITCODE -ne 0) {
    throw "QuantumCore rechazo la delegacion (codigo $LASTEXITCODE)."
}
