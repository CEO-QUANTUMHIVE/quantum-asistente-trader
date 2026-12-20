# Publica una nueva version del instalador en el repo publico de descargas.
#
# La landing apunta SIEMPRE a esta URL, que nunca cambia:
#   https://github.com/CEO-QUANTUMHIVE/quantum-trader-descargas/releases/latest/download/Quantum-Asistente-Trader-Setup.exe
#
# Para que esa URL siga funcionando, el asset se sube con nombre FIJO (sin
# version). Se sube ademas una copia con la version en el nombre, para poder
# volver a una version anterior si hace falta.
#
# Uso:  powershell -ExecutionPolicy Bypass -File deploy\publicar-version.ps1
#       (agregar -SoloSubir si el instalador ya esta compilado)

param(
  [switch]$SoloSubir,
  [string]$Notas = ""
)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$repoDescargas = "CEO-QUANTUMHIVE/quantum-trader-descargas"
$nombreFijo = "Quantum-Asistente-Trader-Setup.exe"

$version = (Get-Content (Join-Path $raiz 'apps\desktop\package.json') -Raw | ConvertFrom-Json).version
if (-not $version) { throw "No pude leer la version de apps/desktop/package.json" }
$tag = "v$version"
Write-Host "Version a publicar: $tag"

if (-not $SoloSubir) {
  Write-Host "Compilando instalador (esto tarda varios minutos)..."
  Push-Location (Join-Path $raiz 'apps\desktop')
  try {
    npm run dist:win
    if ($LASTEXITCODE -ne 0) { throw "El build fallo con codigo $LASTEXITCODE" }
  } finally { Pop-Location }
}

$instalador = Join-Path $raiz "apps\desktop\release\Quantum-Asistente-Trader-Setup-$version.exe"
if (-not (Test-Path $instalador)) { throw "No encontre el instalador: $instalador" }

$info = Get-Item $instalador
Write-Host ("Instalador: {0:N1} MB, compilado {1}" -f ($info.Length/1MB), $info.LastWriteTime)

# latest.yml (y el .blockmap) son los que lee la actualizacion automatica de
# la app (electron-updater): sin ellos las PC nunca se enteran de la version
# nueva (20/12/2026).
$latest = Join-Path $raiz "apps\desktop\release\latest.yml"
if (-not (Test-Path $latest)) { throw "No encontre $latest: sin el, las PC no se actualizan solas." }
$extras = @($latest)
$blockmap = "$instalador.blockmap"
if (Test-Path $blockmap) { $extras += $blockmap }

# Copia con nombre fijo: es la que sostiene el enlace de la landing.
$copiaFija = Join-Path $env:TEMP $nombreFijo
Copy-Item $instalador $copiaFija -Force

# gh escribe en stderr cuando el release no existe, y con ErrorActionPreference
# 'Stop' eso aborta el script. Miramos el codigo de salida en vez del stream.
$previo = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
gh release view $tag --repo $repoDescargas *> $null
$existe = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $previo

if ($existe) {
  Write-Host "El release $tag ya existe: reemplazo los archivos."
  gh release upload $tag $copiaFija $instalador @extras --repo $repoDescargas --clobber
} else {
  $texto = if ($Notas) { $Notas } else { "Version $version de Quantum Asistente Trader." }
  gh release create $tag $copiaFija $instalador @extras --repo $repoDescargas --title "Quantum Asistente Trader $version" --notes $texto
}
if ($LASTEXITCODE -ne 0) { throw "Fallo la publicacion en GitHub" }

Remove-Item $copiaFija -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Publicado. La landing ya sirve esta version sin tocar una linea:"
Write-Host "  https://github.com/$repoDescargas/releases/latest/download/$nombreFijo"
