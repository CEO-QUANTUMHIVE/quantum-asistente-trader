#!/usr/bin/env bash
# Despliega el motor de voz a la VM de Oracle y cambia el agente a esa imagen.
#
# Correr desde Windows con el bash de Git:
#   & "C:\Program Files\Git\bin\bash.exe" apps/motor-voz/desplegar-a-oracle.sh
# Con `bash` tal cual no anda: el del PATH es WSL y no tiene distribucion
# instalada, y tira un error que no dice nada de esto.
#
# Que hace:
#   1. sube src/, Dockerfile y quantum-trader-prompt.md a /tmp/motor-voz-nuevo
#   2. construye la imagen en la VM (la VM es ARM, hay que construirla ahi)
#   3. guarda el contenedor actual con nombre y fecha, y levanta el nuevo con
#      la MISMA configuracion: red host, reinicio unless-stopped y las
#      variables tal cual, sin imprimir ninguna.
#   4. lo mismo para el contenedor de la API, que es el que atiende
#      /api/token y el pasillo /api/replicacion.
#
# Se puede correr apuntando a uno solo con `desplegar-a-oracle.sh api` o
# `desplegar-a-oracle.sh agente`; sin argumento cambia los dos, que es lo que
# conviene: los dos salen del mismo codigo y dejar uno atras del otro es como
# para de hablar con el escritorio (API) o para atender llamadas (agente).
#
# No toca el .env de la VM ni las credenciales: pasan del contenedor viejo al
# nuevo por archivo en la propia VM, que nunca se imprime ni se sube.
#
# DEPENDENCIA DE RED, NO DE IMAGEN: el pasillo /api/replicacion sólo llega
# desde afuera si /home/ubuntu/.voz/nginx.conf tiene
#     location /api/replicacion { proxy_pass http://127.0.0.1:8082; ... }
# El nginx manda todo lo demas de /api/ al 18081, que no conoce esa ruta y
# contesta 405: el panel lo lee como "no hay nadie conectado" y es mentira.
# Ese location se agrego a mano el 2026-10-10 (respaldo
# nginx.conf.bak-20261010-041659). Si un dia se reescribe la config, hay que
# volverlo a poner.
#
# ADVERTENCIA: reinicia agente y API en produccion. Si hay una sesion de voz en
# curso se corta. Correr en un momento sin uso activo.
set -euo pipefail

QUE=${1:-todo}
case "$QUE" in
  agente|api|todo) ;;
  *) echo "Uso: $0 [agente|api|todo]"; exit 2 ;;
esac

VM=ubuntu@150.136.89.118
CLAVE="${SSH_ORACLE:-$HOME/.ssh/quantumcore_oracle}"
FECHA=$(date +%Y%m%d)
CONTEXTO=/tmp/motor-voz-nuevo
AQUI="$(cd "$(dirname "$0")" && pwd)"

r() { ssh -i "$CLAVE" -o BatchMode=yes "$VM" "$@"; }

echo "=== 1/3: subiendo codigo ==="
r "rm -rf $CONTEXTO && mkdir -p $CONTEXTO"
scp -i "$CLAVE" -q -r "$AQUI/src" "$VM:$CONTEXTO/"
scp -i "$CLAVE" -q "$AQUI/Dockerfile" "$AQUI/quantum-trader-prompt.md" "$VM:$CONTEXTO/"
r "echo \"src: \$(find $CONTEXTO/src -type f | wc -l) archivos\""

echo "=== 2/3: construyendo la imagen en la VM ==="
r "cd $CONTEXTO && docker build -t qh-trader-motor:$FECHA . 2>&1 | tail -3"

if [ "$QUE" = "agente" ] || [ "$QUE" = "todo" ]; then
  echo "=== 3/4: cambiando el agente ==="
  # El script que hace el cambio vive en la VM: ahi estan las comillas de los
  # templates de docker, que desde PowerShell se rompen.
  scp -i "$CLAVE" -q "$AQUI/cambiar-agente.sh" "$VM:/tmp/cambiar-agente.sh"
  r 'sed -i "s/\r$//" /tmp/cambiar-agente.sh && IMAGEN_NUEVA=qh-trader-motor:'"$FECHA"' bash /tmp/cambiar-agente.sh'
else
  echo "=== 3/4: el agente queda como esta ==="
fi

if [ "$QUE" = "api" ] || [ "$QUE" = "todo" ]; then
  echo "=== 4/4: cambiando la API ==="
  scp -i "$CLAVE" -q "$AQUI/cambiar-api.sh" "$VM:/tmp/cambiar-api.sh"
  r 'sed -i "s/\r$//" /tmp/cambiar-api.sh && IMAGEN_NUEVA=qh-trader-motor:'"$FECHA"' bash /tmp/cambiar-api.sh'
else
  echo "=== 4/4: la API queda como esta ==="
fi

echo
# El nombre exacto del respaldo lo imprime el guion que lo hace (es el que
# sabe si hubo que agregarle un sufijo); reimprimirlo aca desde una variable
# que no lo tiene apuntaba a un contenedor mas viejo y podia llevar a restaurar
# una imagen de dias atras.
echo "Para volver atras, usá el comando exacto que imprimió el guion arriba."
echo "Respaldos en la VM:  docker ps -a --filter name=previo"
