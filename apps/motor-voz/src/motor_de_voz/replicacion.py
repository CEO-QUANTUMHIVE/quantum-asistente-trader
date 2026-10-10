"""El pasillo entre las instancias de un mismo usuario.

Una orden que una máquina manda tiene que llegar a las demás, y las máquinas
están detrás de routers, en VPSs y en la casa de otro. El motor de voz ya es
el único punto al que todas salen a hablar por su cuenta: acá se le agrega el
pasillo. Nadie tiene que abrir un puerto ni configurar un firewall: cada
escritorio sale hacia el motor, y el motor reenvía.

No es un broker ni un servidor de órdenes. El motor no entiende lo que pasa
por acá: reenvía bytes dentro de una organización y no guarda ninguno. Si el
motor se cae, las máquinas quedan solas y listas; no queda nada a medias.

La organización la define la clave del producto, igual que para los tokens
(`api.py`): quien presenta una clave pertenece al agente que esa clave nombra.
Por eso no hay forma de que una instancia escuche a otra organización: no es
una convención nuestra, es lo mismo que separa los tokens.
"""

from __future__ import annotations

import json
import logging
import os
from collections import defaultdict
from typing import Any, Callable

logger = logging.getLogger("motor-de-voz.replicacion")

# Cómo se le manda bytes a una instancia conectada.
Envio = Callable[[bytes], None]


class AlmacenGrupos:
    """Los grupos viven en el motor, no en ninguna máquina."""

    def leer(self, organizacion: str) -> list[dict[str, Any]]:
        raise NotImplementedError

    def escribir(self, organizacion: str, grupos: list[dict[str, Any]]) -> None:
        raise NotImplementedError


class AlmacenGruposEnMemoria(AlmacenGrupos):
    def __init__(self) -> None:
        self._grupos: dict[str, list[dict[str, Any]]] = {}

    def leer(self, organizacion: str) -> list[dict[str, Any]]:
        return self._grupos.get(organizacion, [])

    def escribir(self, organizacion: str, grupos: list[dict[str, Any]]) -> None:
        self._grupos[organizacion] = grupos


class AlmacenGruposEnArchivo(AlmacenGrupos):
    """Un JSON por organización, junto al resto de los datos del motor."""

    def __init__(self, carpeta: str) -> None:
        self.carpeta = carpeta

    def _ruta(self, organizacion: str) -> str:
        # La organización viene de la clave del producto, nunca del usuario:
        # no puede llevar barras ni saltar de carpeta.
        return os.path.join(self.carpeta, f"grupos-{organizacion}.json")

    def leer(self, organizacion: str) -> list[dict[str, Any]]:
        try:
            with open(self._ruta(organizacion), "r", encoding="utf-8") as archivo:
                datos = json.load(archivo)
            return datos if isinstance(datos, list) else []
        except (OSError, json.JSONDecodeError):
            return []

    def escribir(self, organizacion: str, grupos: list[dict[str, Any]]) -> None:
        os.makedirs(self.carpeta, exist_ok=True)
        with open(self._ruta(organizacion), "w", encoding="utf-8") as archivo:
            json.dump(grupos, archivo, ensure_ascii=False, indent=2)


class Hub:
    """Conexiones vivas y grupos, siempre separados por organización."""

    def __init__(self, grupos: AlmacenGrupos | None = None) -> None:
        self._conexiones: dict[str, dict[str, Envio]] = defaultdict(dict)
        self._cuentas: dict[tuple[str, str], list[dict[str, Any]]] = {}
        # Cómo se llama cada máquina en el panel. Viaja en el registro, que es
        # la única vez que la instancia se presenta: si se tirara, el panel
        # tendría que mostrar un id en vez de un nombre.
        self._nombres: dict[tuple[str, str], str] = {}
        self._grupos = grupos or AlmacenGruposEnMemoria()

    def conectar(self, organizacion: str, instancia: str, enviar: Envio) -> None:
        self._conexiones[organizacion][instancia] = enviar

    def desconectar(self, organizacion: str, instancia: str) -> None:
        self._conexiones.get(organizacion, {}).pop(instancia, None)
        self._cuentas.pop((organizacion, instancia), None)
        self._nombres.pop((organizacion, instancia), None)

    def recibir(
        self, organizacion: str, origen: str, datos: bytes
    ) -> list[tuple[str, bytes]]:
        """A quién hay que reenviar estos bytes. Nunca se lo devuelve al que mandó."""
        try:
            mensaje = json.loads(datos.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return []
        if not isinstance(mensaje, dict):
            return []

        if mensaje.get("tipo") == "registro":
            cuentas = mensaje.get("cuentas")
            self._cuentas[(organizacion, origen)] = list(cuentas) if isinstance(cuentas, list) else []
            self._nombres[(organizacion, origen)] = str(mensaje.get("nombre") or "")[:80]

        destino = self._destinos_de(organizacion, mensaje)
        conectadas = self._conexiones.get(organizacion, {})
        return [
            (instancia, datos)
            for instancia in conectadas
            if instancia != origen and instancia in destino
        ]

    def reenviar(self, organizacion: str, origen: str, datos: bytes) -> int:
        """Manda los bytes a los que corresponda y devuelve a cuántos llegaron.

        Una máquina que se cayó a mitad de la acción no puede frenar a las
        demás: si al reenviar se rompe, se sigue con la que sigue.
        """
        llegaron = 0
        for destino, paquete in self.recibir(organizacion, origen, datos):
            enviar = self._conexiones.get(organizacion, {}).get(destino)
            if not enviar:
                continue
            try:
                enviar(paquete)
                llegaron += 1
            except Exception:  # noqa: BLE001 - una instancia muerta no frena al grupo
                logger.warning("no pude reenviar a %s", destino)
        return llegaron

    def _destinos_de(self, organizacion: str, mensaje: dict[str, Any]) -> set[str]:
        conectadas = set(self._conexiones.get(organizacion, {}))
        if mensaje.get("tipo") != "orden":
            # Los resultados y el resto de los avisos le interesan a la
            # organización entera: el que ejecuta no sabe quién mandó la orden.
            return conectadas
        grupo_id = str(mensaje.get("grupoId") or "").strip()
        miembros: set[str] = set()
        for grupo in self._grupos.leer(organizacion):
            if str(grupo.get("grupoId") or "") != grupo_id:
                continue
            for miembro in grupo.get("miembros", []):
                miembros.add(str(miembro.get("instanciaId") or ""))
        return conectadas & miembros

    def estados(self, organizacion: str) -> dict[str, Any]:
        conectadas = self._conexiones.get(organizacion, {})
        return {
            "instancias": [
                {
                    "instanciaId": instancia,
                    # El nombre viene del registro. Si la máquina no mandó el
                    # suyo (una versión vieja, por ejemplo), el panel mostraría
                    # vacío: se cae en el id, que al menos identifica.
                    "nombre": self._nombres.get((organizacion, instancia), ""),
                    "online": True,
                    "cuentas": self._cuentas.get((organizacion, instancia), []),
                }
                for instancia in conectadas
            ],
            "grupos": self._grupos.leer(organizacion),
        }

    def guardar_grupo(self, organizacion: str, grupo: dict[str, Any]) -> dict[str, Any]:
        grupo_id = str(grupo.get("grupoId") or "").strip() or f"grupo-{len(self._grupos.leer(organizacion)) + 1}"
        limpio = {
            "grupoId": grupo_id,
            "nombre": str(grupo.get("nombre") or grupo_id)[:80],
            "miembros": [
                {"instanciaId": str(m.get("instanciaId") or ""), "login": str(m.get("login") or "")}
                for m in (grupo.get("miembros") or [])
                if str(m.get("instanciaId") or "")
            ],
        }
        grupos = [g for g in self._grupos.leer(organizacion) if g.get("grupoId") != grupo_id]
        grupos.append(limpio)
        self._grupos.escribir(organizacion, grupos)
        return limpio

    def borrar_grupo(self, organizacion: str, grupo_id: str) -> bool:
        grupos = self._grupos.leer(organizacion)
        restantes = [g for g in grupos if str(g.get("grupoId")) != str(grupo_id)]
        if len(restantes) == len(grupos):
            return False
        self._grupos.escribir(organizacion, restantes)
        return True
