# Despliega el motor de voz (apps/motor-voz) a la VM motor-voz-agente:
#   sube src/ + pyproject.toml -> reinstala dependencias -> reinicia
#   quantum-trader-worker.service y quantum-trader-api.service -> healthcheck
#   contra /api/salud.
#
# *** OBsoleto: la VM de GCP ya no existe. ***
# El motor de voz corre ahora en la VM de Oracle (150.136.89.118) como dos
# containers de la imagen qh-trader-motor, no como servicios systemd. Este
# script falla con "This API method requires billing to be enabled", que es lo
# que pasa cuando el proyecto de Google quedo sin facturacion: no es que el
# codigo este mal, es que hay que entrar por desplegar-a-oracle.sh.
#
# No toca el .env del servidor (eso es configurar-servidor-trader.py, aparte,
# y a proposito: las credenciales nunca pasan por este script ni por git).
#
# ADVERTENCIA: reinicia servicios en produccion. Si hay una sesion de voz en
# curso en quantum-trader-worker.service, se corta. Correr en un momento sin
# uso activo.
#
# Uso:  powershell -ExecutionPolicy Bypass -File apps\motor-voz\DESPLEGAR-MOTOR-VOZ.ps1

param(
  [string]$Zona = "us-east1-b",
  [string]$Vm = "motor-voz-agente",
  [string]$DirRemoto = "/home/sergio/quantum-trader-worker",
  [int]$ApiPuerto = 8082
)

$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot

function Invoke-Remoto {
  param([string]$Comando)
  gcloud compute ssh $Vm --zone=$Zona --tunnel-through-iap --command=$Comando
  if ($LASTEXITCODE -ne 0) { throw "Fallo el comando remoto: $Comando" }
}

Write-Host "=== 1/4: Subiendo codigo a $Vm ==="
# Se borra el src remoto antes de subir para no dejar archivos huerfanos de
# una version anterior (scp -r no borra lo que ya no existe del lado local).
Invoke-Remoto "rm -rf $DirRemoto/src"
gcloud compute scp --recurse --zone=$Zona --tunnel-through-iap `
  "$aqui\src" "${Vm}:$DirRemoto/"
if ($LASTEXITCODE -ne 0) { throw "Fallo la subida de src/" }
gcloud compute scp --zone=$Zona --tunnel-through-iap `
  "$aqui\pyproject.toml" "${Vm}:$DirRemoto/pyproject.toml"
if ($LASTEXITCODE -ne 0) { throw "Fallo la subida de pyproject.toml" }

Write-Host "=== 2/4: Instalando dependencias en el venv existente ==="
Invoke-Remoto "cd $DirRemoto && $DirRemoto/.venv/bin/pip install -e . --quiet"

Write-Host "=== 3/4: Reiniciando servicios ==="
Invoke-Remoto "sudo systemctl restart quantum-trader-worker.service quantum-trader-api.service"
Start-Sleep -Seconds 5

Write-Host "Verificando que ambos servicios sigan activos..."
try {
  Invoke-Remoto "systemctl is-active --quiet quantum-trader-worker.service && systemctl is-active --quiet quantum-trader-api.service"
} catch {
  Write-Host "Un servicio no quedo activo. Ultimas lineas de journalctl:"
  Invoke-Remoto "journalctl -u quantum-trader-worker.service --no-pager -n 40 --since '2 minutes ago'"
  Invoke-Remoto "journalctl -u quantum-trader-api.service --no-pager -n 40 --since '2 minutes ago'"
  throw "El despliegue reinicio los servicios pero no quedaron activos. Ver journalctl arriba."
}

Write-Host "=== 4/4: Healthcheck ==="
try {
  Invoke-Remoto "curl -sf http://127.0.0.1:$ApiPuerto/api/salud"
} catch {
  Write-Host "La API no respondio /api/salud. Ultimas lineas de journalctl:"
  Invoke-Remoto "journalctl -u quantum-trader-api.service --no-pager -n 40 --since '2 minutes ago'"
  throw "Healthcheck fallido tras el despliegue."
}

Write-Host ""
Write-Host "Despliegue OK: $Vm corriendo el codigo actual de apps/motor-voz."
