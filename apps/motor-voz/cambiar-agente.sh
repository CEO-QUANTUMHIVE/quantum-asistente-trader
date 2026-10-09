#!/usr/bin/env bash
# Cambia el contenedor del agente a una imagen nueva, conservando su
# configuracion. Corre DENTRO de la VM, subido por desplegar-a-oracle.sh.
#
# Dos accidentes que ya pasaron y por eso el orden de aca abajo:
#
#  1. El rename del contenedor viejo murio porque el nombre
#     "qh-trader-agent-viejo" ya estaba tomado por un contenedor de siete dias
#     atras, y con set -e eso dejo el agente PARADO en el camino. Por eso el
#     respaldo lleva fecha y, si aun asi choque, se agrega un sufijo en vez de
#     abortar.
#  2. Empezar el contenedor nuevo sin parar primero el viejo: los dos corren en
#     red host y pelean por el puerto 8081, el nuevo muere con "address already
#     in use" y el viejo sigue sirviendo la imagen vieja. Se ve como si el
#     despliegue hubiera salido bien y no lo fue. Por eso se PARA el actual
#     antes de levantar el nuevo, y al final se exige que el worker se registre.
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

# Primero se para. El respaldo queda parado con nombre nuevo: si el arranque
# del nuevo sale mal, `docker rename $VIEJO $CONT && docker start $CONT`
# devuelve todo como estaba.
docker stop "$CONT" >/dev/null
docker rename "$CONT" "$VIEJO"
echo "respaldo listo: $VIEJO ($(docker inspect "$VIEJO" --format '{{.Config.Image}}'))"

docker run -d --name "$CONT" --network host --restart unless-stopped \
  --env-file /tmp/agente.env "$IMAGEN_NUEVA" python -m motor_de_voz.agente start >/dev/null

sleep 8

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

# "Up" no alcanza para decir que el despliegue salio: un contenedor que no pudo
# agarrar el puerto queda corriendo y reiniciando sin atender a nadie, y se ve
# sano en el ps. Ya paso. Se exige que el worker se registre de verdad.
if docker logs "$CONT" 2>&1 | grep -q "address already in use"; then
  echo "EL AGENTE NO PUDO AGARRAR EL PUERTO 8081: hay otro contenedor encima."
  echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
  exit 1
fi
if ! docker logs "$CONT" 2>&1 | grep -q "registered worker"; then
  echo "EL AGENTE NO SE REGISTRO EN LIVEKIT: no hay nadie atendiendo."
  echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
  exit 1
fi
echo "agente registrado y atendiendo"
# El nombre exacto del respaldo lo sabe solo este script: por eso el de aca,
# y no el del que lo llama. El suyo puede no llevar el sufijo que se agrego
# cuando el nombre ya estaba tomado, y atrasar a una imagen mucho mas vieja.
echo "Para volver atras:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
