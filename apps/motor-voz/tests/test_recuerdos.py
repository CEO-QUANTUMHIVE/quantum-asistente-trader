"""La memoria filtrada: que guarda, que descarta y como se mantiene al dia."""

import json

from motor_de_voz import notas_del_turno, recuerdos
from motor_de_voz.recuerdos import Accion, Aprendiz, Banco, Recuerdo


def _r(id_, texto, vector, confirmaciones=1, categoria="habito"):
    return Recuerdo(id_, categoria, texto, confirmaciones, vector)


class GuardadoFalso:
    def __init__(self):
        self.proximo = 100
        self.hechos = []

    async def agregar(self, categoria, texto, evidencia, vector):
        self.proximo += 1
        self.hechos.append(("agregar", categoria, texto, evidencia))
        return self.proximo

    async def confirmar(self, id_):
        self.hechos.append(("confirmar", id_))

    async def reemplazar(self, id_viejo, categoria, texto, evidencia, vector):
        self.proximo += 1
        self.hechos.append(("reemplazar", id_viejo, texto))
        return self.proximo


def _aprendiz(banco, respuesta, vectores_por_texto, pedidos=None):
    async def vectorizar(texto):
        return vectores_por_texto.get(texto, [0.0, 0.0, 1.0])

    async def preguntar(mensajes):
        if pedidos is not None:
            pedidos.append(mensajes)
        return json.dumps(respuesta)

    guardado = GuardadoFalso()
    return Aprendiz(banco, vectorizar, preguntar, guardado), guardado


# --- interpretar: el modelo propone, el codigo decide ------------------------


def test_descarta_numeros_del_momento_aunque_el_modelo_los_proponga():
    respuesta = json.dumps(
        {
            "acciones": [
                {"tipo": "nuevo", "categoria": "perfil", "texto": "Su cuenta tiene 10.000 USD de saldo"},
                {"tipo": "nuevo", "categoria": "perfil", "texto": "Opera el Dow con cuenta en 101461,80"},
                {"tipo": "nuevo", "categoria": "perfil", "texto": "Opera de 9 a 11 de la mañana"},
            ]
        }
    )
    acciones = recuerdos.interpretar(respuesta, set())
    assert [a.texto for a in acciones] == ["Opera de 9 a 11 de la mañana"]


def test_descarta_categorias_que_no_existen_como_estrategia():
    respuesta = json.dumps(
        {"acciones": [{"tipo": "nuevo", "categoria": "estrategia", "texto": "Entra en la ruptura del rango"}]}
    )
    assert recuerdos.interpretar(respuesta, set()) == []


def test_confirma_y_reemplaza_solo_sobre_ids_que_se_le_mostraron():
    respuesta = json.dumps(
        {
            "acciones": [
                {"tipo": "confirma", "id": 7},
                {"tipo": "confirma", "id": 99},
                {"tipo": "reemplaza", "id": 99, "categoria": "preferencia", "texto": "Prefiere respuestas cortas"},
            ]
        }
    )
    acciones = recuerdos.interpretar(respuesta, {7})
    assert acciones == [
        Accion("confirma", id=7),
        Accion("nuevo", "preferencia", "Prefiere respuestas cortas"),
    ]


def test_respuesta_ilegible_no_guarda_nada():
    assert recuerdos.interpretar("no se que decirte", set()) == []
    assert recuerdos.interpretar('{"otra": 1}', set()) == []


def test_lee_el_json_aunque_venga_con_texto_alrededor():
    respuesta = 'Listo: {"acciones": [{"tipo": "nuevo", "categoria": "habito", "texto": "Opera solo en la apertura de Nueva York"}]}'
    assert len(recuerdos.interpretar(respuesta, set())) == 1


# --- el aprendiz ---------------------------------------------------------------


async def test_un_mensaje_corto_no_gasta_un_pedido_al_modelo():
    pedidos = []
    aprendiz, guardado = _aprendiz(Banco(), {"acciones": []}, {}, pedidos)
    assert await aprendiz.procesar("ahora ves?") == []
    assert pedidos == []
    assert guardado.hechos == []


async def test_guarda_lo_nuevo_con_la_frase_del_usuario_como_evidencia():
    banco = Banco()
    texto = "Suele mover el stop loss cuando la operación va en contra"
    mensaje = "la verdad es que siempre termino corriendo el stop cuando va en contra"
    aprendiz, guardado = _aprendiz(
        banco,
        {"acciones": [{"tipo": "nuevo", "categoria": "error_reconocido", "texto": texto}]},
        {texto: [1.0, 0.0, 0.0]},
    )
    await aprendiz.procesar(mensaje, "Ok, anotado.")
    assert guardado.hechos == [("agregar", "error_reconocido", texto, mensaje)]
    assert [r.texto for r in banco.todos()] == [texto]


async def test_lo_que_ya_sabe_dicho_de_otra_forma_se_confirma_no_se_duplica():
    viejo = _r(5, "Prefiere respuestas cortas", [1.0, 0.0, 0.0])
    banco = Banco([viejo])
    nuevo = "Le gustan las respuestas breves"
    aprendiz, guardado = _aprendiz(
        banco,
        {"acciones": [{"tipo": "nuevo", "categoria": "preferencia", "texto": nuevo}]},
        {nuevo: [0.99, 0.05, 0.0]},
    )
    await aprendiz.procesar("hablame corto por favor, sin vueltas")
    assert guardado.hechos == [("confirmar", 5)]
    assert len(banco) == 1
    assert banco.todos()[0].confirmaciones == 2


async def test_lo_que_cambio_reemplaza_al_viejo_y_el_viejo_deja_de_valer():
    viejo = _r(5, "Opera el Nasdaq", [1.0, 0.0, 0.0], categoria="perfil")
    banco = Banco([viejo])
    mensaje = "ya no opero mas el nasdaq, ahora solo el dow"
    aprendiz, guardado = _aprendiz(
        banco,
        {"acciones": [{"tipo": "reemplaza", "id": 5, "categoria": "perfil", "texto": "Opera solo el Dow Jones"}]},
        {mensaje: [1.0, 0.0, 0.0], "Opera solo el Dow Jones": [0.0, 1.0, 0.0]},
    )
    await aprendiz.procesar(mensaje)
    assert guardado.hechos == [("reemplazar", 5, "Opera solo el Dow Jones")]
    assert [r.texto for r in banco.todos()] == ["Opera solo el Dow Jones"]


async def test_al_filtro_le_llega_la_respuesta_del_agente_solo_como_contexto():
    pedidos = []
    aprendiz, _ = _aprendiz(Banco(), {"acciones": []}, {}, pedidos)
    await aprendiz.procesar("me parece bien lo que me dijiste recien", "Tu cuenta tiene 10.000 USD")
    sistema, usuario = pedidos[0]
    assert "Nada que haya dicho el asistente" in sistema["content"]
    assert "solo contexto, no se guarda" in usuario["content"]
    assert usuario["content"].rstrip().endswith("me parece bien lo que me dijiste recien")


# --- banco y prompt --------------------------------------------------------------


def test_parecidos_ordena_por_cercania_y_corta_lo_que_no_tiene_que_ver():
    banco = Banco(
        [
            _r(1, "cerca", [1.0, 0.0, 0.0]),
            _r(2, "medio", [0.7, 0.7, 0.0]),
            _r(3, "lejos", [0.0, 0.0, 1.0]),
        ]
    )
    assert [r.texto for r, _ in banco.parecidos([1.0, 0.0, 0.0])] == ["cerca", "medio"]


def test_fijos_son_los_mas_confirmados():
    banco = Banco([_r(1, "a", [1, 0], 1), _r(2, "b", [1, 0], 4), _r(3, "c", [1, 0], 2)])
    assert [r.texto for r in banco.fijos(2)] == ["b", "c"]


def test_el_prompt_avisa_que_la_memoria_se_guarda_solo_con_aprender():
    vacio = recuerdos.bloque_para_prompt([])
    assert "SOLO mientras el botón Ver y aprender" in vacio and "- " not in vacio
    assert "no preguntes si lo anotás" in vacio
    bloque = recuerdos.bloque_para_prompt([_r(1, "Opera el Dow", [1.0])])
    assert "- Opera el Dow" in bloque and "MT5" in bloque


def test_la_nota_del_turno_trae_los_recuerdos_relacionados():
    nota = notas_del_turno.armar(
        hablada=False, pantalla_posible=False, hay_imagen=False, recuerdos=["Opera el Dow"]
    )
    assert "Opera el Dow" in nota
    sin = notas_del_turno.armar(hablada=False, pantalla_posible=False, hay_imagen=False)
    assert "Recuerdos" not in sin


def test_una_palabra_en_comun_rescata_lo_que_el_vector_no_alcanza():
    banco = recuerdos.Banco(
        [_r(1, "Sale a caminar después de perder", [1.0, 0.0]), _r(2, "Escucha música clásica", [0.0, 1.0])]
    )
    vector = [0.35, 0.94]  # parecido al 1: 0.35, debajo del umbral
    assert [r.id for r, _ in banco.parecidos(vector)] == [2]
    assert 1 in [r.id for r, _ in banco.relacionados("me voy a CAMINAR un rato, despues de perdér", vector)]


def test_la_palabra_que_esta_en_todos_no_suma():
    banco = recuerdos.Banco([_r(i, f"Opera cosa{i}", [0.4, 0.917]) for i in range(1, 7)])
    assert banco.relacionados("que opera hoy", [1.0, 0.0]) == []
