#!/usr/bin/env bash
# Despliega el motor de voz a la VM de Oracle y cambia el agente a esa imagen.
#
# Correr desde Windows:  bash apps/motor-voz/desplegar-a-oracle.sh
# (usa el ssh de la VM, que no esta en el PATH de Windows)
#
# Que hace:
#   1. sube src/, Dockerfile y quantum-trader-prompt.md a /tmp/motor-voz-nuevo
#   2. construye la imagen en la VM (la VM es ARM, hay que construirla ahi)
#   3. guarda el contenedor actual con nombre y fecha, y levanta el nuevo con
#      la MISMA configuracion: red host, reinicio unless-stopped y las
#      variables tal cual, sin imprimir ninguna.
#
# No toca el .env de la VM ni las credenciales: pasan del contenedor viejo al
# nuevo por archivo en la propia VM, que nunca se imprime ni se sube.
#
# ADVERTENCIA: reinicia el agente en produccion. Si hay una sesion de voz en
# curso se corta. Correr en un momento sin uso activo.
set -euo pipefail

VM=ubuntu@150.136.89.118
CLAVE="${SSH_ORACLE:-$HOME/.ssh/quantumcore_oracle}"
CONT=qh-trader-agent
FECHA=$(date +%Y%m%d)
VIEJO=qh-trader-agent-previo-$FECHA
CONTEXTo=/tmp/motor-voz-nuevo
AQUI="$(cd "$(dirname "$0")" && pwd)"

r() { ssh -i "$CLAVE" -o BatchMode=yes "$VM" "$@"; }

echo "=== 1/3: subiendo codigo ==="
r "rm -rf $CONTEXTo && mkdir -p $CONTEXTo"
scp -i "$CLAVE" -q -r "$AQUI/src" "$VM:$CONTEXTo/"
scp -i "$CLAVE" -q "$AQUI/Dockerfile" "$AQUI/quantum-trader-prompt.md" "$VM:$CONTEXTo/"
r "echo \"src: \$(find $CONTEXTo/src -type f | wc -l) archivos\""

echo "=== 2/3: construyendo la imagen en la VM ==="
r "cd $CONTEXTo && docker build -t qh-trader-motor:$FECHA . 2>&1 | tail -3"

echo "=== 3/3: cambiando el agente ==="
# El script que hace el cambio vive en la VM: ahi estan las comillas de los
# templates de docker, que desde PowerShell se rompen.
scp -i "$CLAVE" -q "$AQUI/cambiar-agente.sh" "$VM:/tmp/cambiar-agente.sh"
r 'sed -i "s/\r$//" /tmp/cambiar-agente.sh && IMAGEN_NUEVA=qh-trader-motor:'"$FECHA"' bash /tmp/cambiar-agente.sh'

echo
echo "Para volver atras:"
echo "  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
