<#
.SYNOPSIS
    Alias compatible; delega al CEO, no directamente a Alibaba.

.DESCRIPTION
    Este nombre queda sólo para no romper comandos anteriores. La ruta nueva
    es `delegar_trabajo.ps1`: el CEO delega al pool y el router decide luego
    qué proveedor o agente ejecuta.

.EXAMPLE
    .\herramientas\delegar_a_alibaba.ps1 \
      -Titulo "Agregar alerta RSI" \
      -Objetivo "Implementar alertas configurables..." \
      -Resultado "Rama con pruebas focalizadas verdes" \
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

& (Join-Path $PSScriptRoot "delegar_trabajo.ps1") `
    -Titulo $Titulo `
    -Objetivo $Objetivo `
    -Resultado $Resultado `
    -Tipo $Tipo `
    -SoloVistaPrevia:$SoloVistaPrevia
