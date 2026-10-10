"""El pasillo entre instancias: reenvía lo que una manda a las suyas, y nada más."""

import json

import pytest

from motor_de_voz.replicacion import (
    AlmacenGruposEnArchivo,
    AlmacenGruposEnMemoria,
    Hub,
)


def _orden(grupo_id: str = "mesa") -> bytes:
    return json.dumps(
        {"v": 1, "tipo": "orden", "id": "o-1", "grupoId": grupo_id, "accion": "abrir"}
    ).encode("utf-8")


def _hub_con(*instancias: str, organizacion: str = "org-a") -> Hub:
    hub = Hub()
    for instancia in instancias:
        hub.conectar(organizacion, instancia, lambda datos: None)
    return hub


def test_reenvia_a_las_demas_y_nunca_al_que_mando():
    hub = _hub_con("maquina-1", "maquina-2", "maquina-3")
    resultado = json.dumps({"v": 1, "tipo": "resultado", "id": "o-1", "ok": True}).encode("utf-8")

    destino = hub.recibir("org-a", "maquina-1", resultado)

    assert sorted(instancia for instancia, _ in destino) == ["maquina-2", "maquina-3"]


def test_el_resultado_de_quien_ejecuto_llega_al_que_mando():
    # El que ejecuta no sabe quién mandó la orden, así que el resultado va a
    # la organización entera: ahí está el maestro esperando saber si 4 o 5
    # contestaron.
    hub = _hub_con("maquina-1", "maquina-2")
    hub.guardar_grupo(
        "org-a",
        {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "maquina-2", "login": "2"}]},
    )
    hub.recibir("org-a", "maquina-1", _orden())
    resultado = json.dumps({"v": 1, "tipo": "resultado", "id": "o-1", "ok": True}).encode("utf-8")

    destino = dict(hub.recibir("org-a", "maquina-2", resultado))

    assert b'"ok": true' in destino["maquina-1"]


def test_no_cruza_organizaciones():
    # La misma máquina identificada con otra clave de producto: otra
    # organización, y por más que esté en el grupo no se entera de nada.
    hub = Hub()
    hub.guardar_grupo(
        "org-a",
        {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "vps-9", "login": "9"}]},
    )
    hub.conectar("org-a", "maquina-1", lambda datos: None)
    hub.conectar("org-b", "vps-9", lambda datos: None)

    assert hub.recibir("org-a", "maquina-1", _orden()) == []


def test_la_orden_solo_va_a_los_miembros_del_grupo():
    hub = _hub_con("vps-1", "vps-2", "vps-3")
    hub.guardar_grupo(
        "org-a",
        {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "vps-2", "login": "2"}]},
    )

    destino = hub.recibir("org-a", "vps-1", _orden())

    assert [instancia for instancia, _ in destino] == ["vps-2"]


def test_una_orden_sin_grupo_no_va_a_nadie():
    hub = _hub_con("vps-1", "vps-2")

    destino = hub.recibir("org-a", "vps-1", _orden(grupo_id=""))

    assert destino == []


def test_desconectado_no_recibe():
    hub = _hub_con("vps-1")
    hub.guardar_grupo(
        "org-a",
        {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "vps-2", "login": "2"}]},
    )
    hub.conectar("org-a", "vps-2", lambda datos: None)
    hub.desconectar("org-a", "vps-2")

    assert hub.recibir("org-a", "vps-1", _orden()) == []


def test_el_registro_guarda_las_cuentas_que_anuncia():
    hub = _hub_con("vps-1")
    registro = json.dumps(
        {"v": 1, "tipo": "registro", "instanciaId": "vps-1", "cuentas": [{"login": "1001"}]}
    ).encode("utf-8")

    hub.recibir("org-a", "vps-1", registro)

    assert hub.estados("org-a")["instancias"][0]["cuentas"] == [{"login": "1001"}]


def test_el_registro_guarda_el_nombre_de_la_maquina():
    # El nombre viaja en el registro, que es la única vez que la instancia se
    # presenta. Si se tirara, el panel tendría que mostrar el id de la máquina
    # en la columna "Máquina", que no le dice nada a nadie.
    hub = _hub_con("vps-1")
    registro = json.dumps(
        {
            "v": 1,
            "tipo": "registro",
            "instanciaId": "vps-1",
            "nombre": "VPS del hermano",
            "cuentas": [],
        }
    ).encode("utf-8")

    hub.recibir("org-a", "vps-1", registro)

    assert hub.estados("org-a")["instancias"][0]["nombre"] == "VPS del hermano"


def test_una_maquina_sin_nombre_no_deja_la_celda_en_blanco():
    # Un registro de una versión anterior no trae nombre. Se devuelve vacío y
    # es el panel el que cae en el id: acá sólo se comprueba que no inventa.
    hub = _hub_con("vps-1")
    registro = json.dumps({"v": 1, "tipo": "registro", "instanciaId": "vps-1"}).encode("utf-8")

    hub.recibir("org-a", "vps-1", registro)

    assert hub.estados("org-a")["instancias"][0]["nombre"] == ""


def test_al_desconectar_se_va_el_nombre_junto_con_las_cuentas():
    hub = _hub_con("vps-1")
    hub.recibir(
        "org-a",
        "vps-1",
        json.dumps({"v": 1, "tipo": "registro", "instanciaId": "vps-1", "nombre": "VPS"}).encode("utf-8"),
    )

    hub.desconectar("org-a", "vps-1")

    assert hub.estados("org-a")["instancias"] == []


def test_bytes_sin_sentido_se_descartan():
    hub = _hub_con("vps-1")

    assert hub.recibir("org-a", "vps-1", b"\xff\xfe no soy json") == []


def test_guardar_un_grupo_lo_lee_el_que_sigue():
    hub = Hub()
    hub.guardar_grupo(
        "org-a", {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "vps-2", "login": "2"}]}
    )

    grupos = hub.estados("org-a")["grupos"]

    assert grupos[0]["grupoId"] == "mesa"
    assert grupos[0]["miembros"] == [{"instanciaId": "vps-2", "login": "2"}]


def test_borrar_un_grupo_desaparece_y_no_se_queja_si_no_existia():
    hub = Hub()
    hub.guardar_grupo("org-a", {"grupoId": "mesa", "nombre": "Mesa", "miembros": []})

    assert hub.borrar_grupo("org-a", "mesa") is True
    assert hub.borrar_grupo("org-a", "mesa") is False


def test_el_grupo_sobrevive_a_un_reinicio_del_motor(tmp_path):
    almacen = AlmacenGruposEnArchivo(str(tmp_path))
    hub = Hub(almacen)
    hub.guardar_grupo("org-a", {"grupoId": "mesa", "nombre": "Mesa", "miembros": []})

    hub_fresco = Hub(AlmacenGruposEnArchivo(str(tmp_path)))

    assert hub_fresco.estados("org-a")["grupos"][0]["grupoId"] == "mesa"


def test_una_organizacion_no_le_lee_el_archivo_a_otra(tmp_path):
    almacen = AlmacenGruposEnArchivo(str(tmp_path))
    almacen.escribir("org-a", [{"grupoId": "mesa", "nombre": "Mesa", "miembros": []}])

    assert almacen.leer("org-b") == []


def test_un_archivo_corrupto_no_tumba_el_motor(tmp_path):
    ruta = tmp_path / "grupos-org-a.json"
    ruta.write_text("{esto no es un json", encoding="utf-8")

    assert AlmacenGruposEnArchivo(str(tmp_path)).leer("org-a") == []


def test_el_almacen_en_memoria_no_se_mezcla_entre_organizaciones():
    almacen = AlmacenGruposEnMemoria()
    almacen.escribir("org-a", [{"grupoId": "mesa", "nombre": "Mesa", "miembros": []}])

    assert almacen.leer("org-b") == []
    assert len(almacen.leer("org-a")) == 1


@pytest.mark.parametrize("grupo_id", ["", "   ", "mesa"])
def test_acepta_el_grupo_id_que_el_producto_mande(grupo_id):
    hub = _hub_con("vps-1", "vps-2")
    hub.guardar_grupo("org-a", {"grupoId": "mesa", "nombre": "Mesa", "miembros": [{"instanciaId": "vps-2", "login": "2"}]})

    destino = hub.recibir("org-a", "vps-1", _orden(grupo_id=grupo_id))

    assert bool(destino) is bool(grupo_id.strip())
