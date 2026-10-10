#!/usr/bin/env bash
# Cambia el contenedor de la API a una imagen nueva, conservando su
# configuracion. Corre DENTRO de la VM, subido por desplegar-a-oracle.sh.
#
# Es al hermano de cambiar-agente.sh: el agente se mide por "registered
# worker" y la API por sus rutas. Si se usara el guion del agente para la API,
# terminaria diciendo que fallo cuando en realidad esta sirviendo bien, y lo
# inverso seria peor: un agente caido que el guion da por bueno.
#
# Dos detalles que no se pueden perder:
#
#  1. El contenedor viejo se PARA y se renombra antes de levantar el nuevo.
#     Los dos usan red host: si el viejo sigue corriendo, el nuevo muere con
#     "address already in use" y queda sirviendo la imagen vieja. Se ve como un
#     despliegue que salio bien y no lo fue.
#
#  2. Los grupos que el usuario arma desde el panel viven en
#     QH_REPLICACION_DATOS. Si apunta adentro del contenedor, el proximo
#     cambio de imagen se los lleva puestos. Por eso se monta un directorio
#     de la VM: lo que se arma a mano sigue ahi despues de cualquier deploy.
#
# Las variables no se imprimen: pasan por un archivo en la VM.
set -euo pipefail

CONT=${CONT:-qh-trader-api}
IMAGEN_NUEVA=${IMAGEN_NUEVA:?pasar IMAGEN_NUEVA=qh-trader-motor:AAAAAMMDD}
FECHA=$(date +%Y%m%d)
VIEJO="$CONT-previo-$FECHA"
DATOS=/opt/qh-replicacion

if docker ps -a --format '{{.Names}}' | grep -qx "$VIEJO"; then
  sufijo=1
  while docker ps -a --format '{{.Names}}' | grep -qx "$VIEJO-$sufijo"; do
    sufijo=$((sufijo + 1))
  done
  VIEJO="$VIEJO-$sufijo"
fi

# Configuracion del contenedor vivo, que va a un archivo que no se imprime ni
# se sube.
docker inspect "$CONT" --format '{{range .Config.Env}}{{println .}}{{end}}' > /tmp/api.env
echo "variables recuperadas: $(grep -c . /tmp/api.env)"

# El directorio de los grupos vive en la VM y el usuario de ssh no es root:
# sin sudo, mkdir falla y el guion se corta ANTES de tocar el contenedor, que
# es justo donde tiene que cortarse.
sudo mkdir -p "$DATOS"
sudo chmod 777 "$DATOS"

docker stop "$CONT" >/dev/null
docker rename "$CONT" "$VIEJO"
echo "respaldo listo: $VIEJO ($(docker inspect "$VIEJO" --format '{{.Config.Image}}'))"

docker run -d --name "$CONT" --network host --restart unless-stopped \
  -v "$DATOS:/datos" \
  --env-file /tmp/api.env \
  -e QH_REPLICACION_DATOS=/datos \
  "$IMAGEN_NUEVA" python -m motor_de_voz.api >/dev/null

sleep 6

echo "--- estado ---"
docker ps -a --filter "name=$CONT" --format '{{.Names}} | {{.Status}} | {{.Image}}'

echo "--- arranque (trazas de error, si las hay) ---"
docker logs "$CONT" 2>&1 | grep -iE 'traceback|error|exception' | head -5 || echo "sin errores en el arranque"
docker logs "$CONT" 2>&1 | tail -3

# Ninguna variable puede perderse en el camino: si falta alguna, la API arranca
# igual pero sin las claves, y eso se ve sano hasta que rechaza un token.
docker exec "$CONT" env | sed 's/=.*//' | grep . | sort > /tmp/vars-nuevas.txt
sed 's/=.*//' /tmp/api.env | grep . | sort > /tmp/vars-viejas.txt
faltan=$(comm -23 /tmp/vars-viejas.txt /tmp/vars-nuevas.txt || true)
if [ -n "$faltan" ]; then
  echo "FALTAN VARIABLES EN EL CONTENEDOR NUEVO: $faltan"
  echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
  exit 1
fi
echo "variables: ninguna perdida"

# "Up" no alcanza: un contenedor que no pudo agarrar el puerto queda corriendo
# y reiniciando sin atender a nadie, y se ve sano en el ps. Ya paso.
if docker logs "$CONT" 2>&1 | grep -q "address already in use"; then
  echo "LA API NO PUDO AGARRAR EL PUERTO 8082: hay otro contenedor encima."
  echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
  exit 1
fi

# Las tres rutas que el escritorio usa. Sin clave se espera 401/403, que
# tambien prueba que la ruta existe: 405 en /api/replicacion/grupos significa
# que el codigo nuevo no esta en la imagen, porque lo unico que responde ahi
# es el handler OPTIONS /api/{resto}. Se toma como fallo y no se pasa por alto.
salud=$(curl -s -m 5 http://127.0.0.1:8082/api/salud || true)
if [ -z "$salud" ]; then
  echo "LA API NO CONTESTA EN 8082."
  echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
  exit 1
fi
echo "salud: $salud"

codigo=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8082/api/replicacion/grupos || echo 000)
case "$codigo" in
  200|401|403) echo "/api/replicacion/grupos -> $codigo" ;;
  *)
    echo "EL PASILLO NO RESPONDE: /api/replicacion/grupos contesto $codigo (se esperaba 200/401/403)."
    echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
    exit 1
    ;;
esac

# /api/token es POST: un GET contesta 405 y eso es correcto. Lo que no puede
# dar es 404, que seria la ruta borrada.
token=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8082/api/token || echo 000)
case "$token" in
  400|401|403|405) echo "/api/token -> $token" ;;
  *)
    echo "/api/token contesto $token (se esperaba 400/401/403/405)."
    echo "Volve atras con:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
    exit 1
    ;;
esac

echo "api sirviendo y con el pasillo"
echo "Para volver atras:  docker rm -f $CONT && docker rename $VIEJO $CONT && docker start $CONT"
