# Abre TradingView Desktop con el canal CDP en el puerto 9222.
#
# El paquete MSIX no acepta argumentos propios (AppsFolder los descarta e
# Invoke-CommandInDesktopPackage devuelve 0x800704C7), pero sus archivos SI se
# pueden leer. Copiamos el paquete fuera de WindowsApps y ejecutamos esa copia.
# Fuera del contenedor MSIX el sandbox de Chromium no arranca, de ahi --no-sandbox.

$ErrorActionPreference = 'Stop'
$puerto = 9222
$destino = Join-Path $env:LOCALAPPDATA 'QuantumTrader\TradingViewCDP'
$marcador = Join-Path $destino '.origen-quantum'

$paquete = Get-AppxPackage -Name "*TradingView*" | Select-Object -First 1
if (-not $paquete) { throw "TradingView Desktop no esta instalado." }
$origen = $paquete.InstallLocation

if ((Test-Path (Join-Path $destino 'TradingView.exe')) -and
    (Test-Path $marcador) -and
    ((Get-Content $marcador -Raw).Trim() -eq $origen)) {
  Write-Host "Copia local al dia."
} else {
  Write-Host "Copiando TradingView fuera de WindowsApps (una sola vez por version)..."
  New-Item -ItemType Directory -Force -Path $destino | Out-Null
  robocopy $origen $destino /E /R:0 /W:0 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy fallo con codigo $LASTEXITCODE" }
  Set-Content -Path $marcador -Value $origen -Encoding utf8
}

Get-Process TradingView -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

Start-Process -FilePath (Join-Path $destino 'TradingView.exe') `
  -ArgumentList "--remote-debugging-port=$puerto", "--no-sandbox", "--disable-gpu-sandbox"

Write-Host "Esperando el canal CDP..."
$abierto = $false
foreach ($i in 1..40) {
  Start-Sleep -Seconds 1
  try {
    $targets = (Invoke-WebRequest "http://127.0.0.1:$puerto/json/list" -UseBasicParsing -TimeoutSec 2).Content | ConvertFrom-Json
    if ($targets) {
      $abierto = $true
      # El grafico aparece recien cuando hay una pestana de chart abierta.
      $chart = $targets | Where-Object { $_.url -match 'tradingview\.com/chart' } | Select-Object -First 1
      if ($chart) { Write-Host "LISTO - CDP en $puerto con grafico activo."; exit 0 }
    }
  } catch {}
}

if ($abierto) {
  Write-Host "LISTO - CDP en $puerto. Abri una pestana de grafico en TradingView para operarlo."
  exit 0
}
throw "El canal CDP no aparecio en $puerto."
