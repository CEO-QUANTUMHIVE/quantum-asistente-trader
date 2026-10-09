#!/usr/bin/env bash
# Cambia el contenedor del agente a una imagen nueva, conservando su
# configuracion. Corre DENTRO de la VM, subido por desplegar-a-oracle.sh.
#
# Se guardo en el repo porque el primer intento fallo aca: el rename del
# contenedor viejo murio porque el nombre "qh-trader-agent-viejo" ya estaba
# tomado por un contenedor de siete dias atras, y con set -e eso dejo el agente
# PARADO en el camino. Por eso el respaldo lleva fecha y, si aun asi choque,
# se agrega un sufijo en vez de abortar.
#
# Las variables no se imprimen: pasan por un archivo en la VM.
set -euo pipefail

CONT=${CONT:-qh-trader-agent}
IMAGEN_NUEVA=${IMAGEN_NUEVA:?pasar IMAGEN_NUEVA=qh-trader-motor:AAAAAMMDD}
FECHA=$(date +%Y%m%d)
VIEJO=qh-trader-agent-previo-$FECHA

if docker ps -a --format '{{.Names}}' | grep -qx "$VIEJO"; then
  sufijo=1
  while docker ps -a --format '{{.Names}}' | grep -qx "$VIEJO-$sufijo"; do
    sufijo=$((sufijo + 1))
  done
  VIEJO="$VIEJO-$sufijo"
fi

# Configuracion del contenedor vivo: red host, reinicio y las variables, que
# van a un archivo que no se imprime ni se sube.
docker inspect "$CONT" --format '{{range .Config.Env}}{{println .}}{{end}}' > /tmp/agente.env
echo "variables recuperadas: $(grep -c . /tmp/agente.env)"

docker rename "$CONT" "$VIEJO"
echo "respaldo listo: $VIEJO ($(docker inspect "$VIEJO" --format '{{.Config.Image}}'))"

docker run -d --name "$CONT" --network host --restart unless-stopped \
  --env-file /tmp/agente.env "$IMAGEN_NUEVA" python -m motor_de_voz.agente start >/dev/null

sleep 6

echo "--- estado ---"
docker ps -a --filter "name=$CONT" --format '{{.Names}} | {{.Status}} | {{.Image}}'
echo "herramientas declaradas: $(docker exec "$CONT" grep -c 'llm.function_tool' /app/src/motor_de_voz/herramientas_escritorio.py)"
echo "menciones de trader_bitacora: $(docker exec "$CONT" grep -c trader_bitacora /app/src/motor_de_voz/herramientas_escritorio.py)"

echo "--- arranque (trazas de error, si las hay) ---"
docker logs "$CONT" 2>&1 | grep -iE 'traceback|error|exception' | head -5 || echo "sin errores en el arranque"
docker logs "$CONT" 2>&1 | tail -3

# Ninguna variable puede perderse en el camino: si falta alguna, el agente
# arranca igual pero sin las claves, y eso se ve sano hasta que falla a mitad
# de una conversacion.
docker exec "$CONT" env | sed 's/=.*//' | grep . | sort > /tmp/vars-nuevas.txt
sed 's/=.*//' /tmp/agente.env | grep . | sort > /tmp/vars-viejas.txt
faltan=$(comm -23 /tmp/vars-viejas.txt /tmp/vars-nuevas.txt || true)
if [ -n "$faltan" ]; then
  echo "FALTAN VARIABLES EN EL CONTENEDOR NUEVO: $faltan"
  exit 1
fi
echo "variables: ninguna perdida"
