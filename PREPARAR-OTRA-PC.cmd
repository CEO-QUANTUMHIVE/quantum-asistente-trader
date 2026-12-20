@echo off
rem Se ejecuta UNA vez, en la otra PC, con doble clic. Pide permiso de administrador.
rem Prende el servidor SSH de Windows para que la PC de Sergio entre por la red local.
rem   - Entra solo quien tenga la clave privada: las contrasenas quedan desactivadas.
rem   - El firewall acepta solo equipos de la misma red.
rem Para deshacerlo (PowerShell como administrador):
rem   Stop-Service sshd; Set-Service sshd -StartupType Disabled
setlocal
set "YO=%~f0"
fltmc >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath $env:YO -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:YO); Invoke-Expression $t.Substring($t.LastIndexOf('#INICIO-PS'))"
echo.
pause
exit /b

#INICIO-PS
$ErrorActionPreference = 'Stop'
$clave = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIACF4poLAVK8vWHz/k6EN9v9vwMT7/VmMci6Weh1ihU+ puente-quantumhive'
$carpeta = Join-Path $env:ProgramData 'ssh'
$regla = 'OpenSSH-Server-In-TCP'
$marca = '# --- puente quantumhive ---'

function Paso($texto) { Write-Host ''; Write-Host "> $texto" -ForegroundColor Cyan }

function Agregar-Clave($archivo) {
  $lineas = @()
  if (Test-Path $archivo) { $lineas = @(Get-Content $archivo | Where-Object { $_.Trim() }) }
  if ($lineas -notcontains $clave) { $lineas += $clave }
  [IO.File]::WriteAllText($archivo, (($lineas -join "`r`n") + "`r`n"))
}

try {
  Paso 'Instalando el servidor SSH de Windows (la primera vez tarda unos minutos)'
  if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) {
    $parte = Get-WindowsCapability -Online -Name 'OpenSSH.Server*' | Select-Object -First 1
    if (-not $parte) { throw 'Este Windows no ofrece OpenSSH Server.' }
    Add-WindowsCapability -Online -Name $parte.Name | Out-Null
  }
  Set-Service sshd -StartupType Automatic
  Start-Service sshd

  Paso 'Autorizando la clave de la PC de Sergio'
  # Windows lee este archivo para los administradores e ignora el del perfil.
  # Los SID van en vez de los nombres porque cambian con el idioma.
  $deAdmins = Join-Path $carpeta 'administrators_authorized_keys'
  Agregar-Clave $deAdmins
  icacls $deAdmins /inheritance:r /grant '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls no pudo proteger $deAdmins" }

  # El usuario que esta sentado en la PC, que puede no ser el administrador que
  # acepto el permiso. Si no es administrador, su clave se lee de su perfil.
  $sesion = (Get-CimInstance Win32_ComputerSystem).UserName
  if (-not $sesion) { $sesion = "$env:COMPUTERNAME\$env:USERNAME" }
  $sid = (New-Object Security.Principal.NTAccount $sesion).Translate([Security.Principal.SecurityIdentifier]).Value
  $perfil = (Get-CimInstance Win32_UserProfile -Filter "SID='$sid'").LocalPath
  if ($perfil) {
    $suya = Join-Path $perfil '.ssh'
    New-Item -ItemType Directory -Force $suya | Out-Null
    Agregar-Clave (Join-Path $suya 'authorized_keys')
  }

  Paso 'Desactivando la entrada con contrasena'
  $config = Join-Path $carpeta 'sshd_config'
  $antes = [IO.File]::ReadAllText($config)
  if (-not $antes.Contains($marca)) {
    Copy-Item $config "$config.antes-del-puente" -Force
    # Va arriba de todo: sshd se queda con el primer valor que encuentra.
    $nuevo = @($marca, 'PubkeyAuthentication yes', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', '') -join "`r`n"
    [IO.File]::WriteAllText($config, $nuevo + "`r`n" + $antes)
    & (Join-Path $env:WINDIR 'System32\OpenSSH\sshd.exe') -t
    if ($LASTEXITCODE -ne 0) {
      [IO.File]::WriteAllText($config, $antes)
      throw 'sshd rechazo la configuracion. Quedo como estaba.'
    }
  }
  Restart-Service sshd

  Paso 'Abriendo el firewall solo para la red local'
  if (Get-NetFirewallRule -Name $regla -ErrorAction SilentlyContinue) {
    Set-NetFirewallRule -Name $regla -Enabled True -Profile Any -RemoteAddress LocalSubnet
  } else {
    New-NetFirewallRule -Name $regla -DisplayName 'OpenSSH Server (puente QuantumHive)' -Direction Inbound -Protocol TCP -LocalPort 22 -Action Allow -Profile Any -RemoteAddress LocalSubnet | Out-Null
  }

  $red = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1
  $ip = @($red.IPv4Address)[0].IPAddress
  $huella = (& (Join-Path $env:WINDIR 'System32\OpenSSH\ssh-keygen.exe') -lf (Join-Path $carpeta 'ssh_host_ed25519_key.pub')).Split(' ')[1]
  $linea = "$($sesion.Split('\')[-1])@$ip $huella"

  Write-Host ''
  Write-Host 'LISTO. Pasale esta linea a Claude (ya quedo copiada):' -ForegroundColor Green
  Write-Host ''
  Write-Host "  $linea" -ForegroundColor Yellow
  Set-Clipboard $linea
} catch {
  Write-Host ''
  Write-Host "FALLO: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Sacale una foto a esta ventana y pasasela a Claude.'
}
