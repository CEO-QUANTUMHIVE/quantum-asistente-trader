"""La memoria de las charlas: que temas saca, que descarta y que manda por turno."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

from motor_de_voz import agente, notas_del_turno  # noqa: F401  (agente: que importe sin romper)
from motor_de_voz.episodios import (
    TURNOS_POR_RESUMEN,
    BancoTemas,
    Cronista,
    Tema,
    Transcripcion,
    armar_pedido,
    cita_respaldada,
    cuando,
    interpretar,
    para_el_turno,
)

AHORA = datetime(2026, 12, 18, 20, 0, tzinfo=timezone.utc)


def _t(id_, texto, vector, dias=1, veces=1):
    return Tema(id_, texto, vector, AHORA - timedelta(days=dias), veces)


class GuardadoFalso:
    def __init__(self):
        self.proximo = 100
        self.hechos = []
        self.citas = []

    async def agregar(self, texto, vector, cita=""):
        self.proximo += 1
        self.hechos.append(("agregar", texto))
        self.citas.append(cita)
        return self.proximo

    async def actualizar(self, id_, texto, vector, cita=""):
        self.hechos.append(("actualizar", id_, texto))
        self.citas.append(cita)


def _cronista(banco, respuesta, vectores_por_texto=None, pedidos=None, falla=False):
    vectores_por_texto = vectores_por_texto or {}

    async def vectorizar(texto):
        return vectores_por_texto.get(texto, [0.0, 0.0, 1.0])

    async def preguntar(mensajes):
        if pedidos is not None:
            pedidos.append(mensajes)
        if falla:
            raise RuntimeError("Groq no contesta")
        return json.dumps(respuesta)

    guardado = GuardadoFalso()
    return Cronista(banco, vectorizar, preguntar, guardado, ahora=lambda: AHORA), guardado


def _charla(*mensajes):
    charla = Transcripcion()
    for rol, texto in mensajes:
        charla.agregar(rol, texto)
    return charla


# --- Transcripcion -----------------------------------------------------------


def test_la_transcripcion_solo_toma_usuario_y_asistente_y_recorta():
    charla = _charla(("system", "prompt"), ("user", "  hola   che  "), ("assistant", "x" * 5000), ("user", ""))
    assert charla.mensajes[0] == ("user", "hola che")
    assert len(charla.mensajes) == 2
    assert len(charla.mensajes[1][1]) == 700


def test_toca_resumir_cada_tantos_mensajes_del_usuario():
    charla = Transcripcion()
    for i in range(TURNOS_POR_RESUMEN - 1):
        charla.agregar("user", f"mensaje numero {i} con algo")
        charla.agregar("assistant", "respuesta")
    assert not charla.toca_resumir()
    charla.agregar("user", "uno mas y ya toca")
    assert charla.toca_resumir()
    charla.marcar(len(charla.mensajes))
    assert not charla.toca_resumir()


# --- Interpretar -------------------------------------------------------------


DICHO = "che, miremos la ruptura del oro en H1 y despues seguimos con el riesgo"
C = "miremos la ruptura del oro en H1"


def test_interpretar_descarta_numeros_del_momento_cortos_y_tipos_raros():
    respuesta = json.dumps(
        {
            "temas": [
                {"tipo": "nuevo", "texto": "Revisaron un setup de ruptura en XAUUSD en H1 y quedo pendiente probarlo", "cita": C},
                {"tipo": "nuevo", "texto": "El oro estaba en 2650.35 cuando hablaron", "cita": C},
                {"tipo": "nuevo", "texto": "corto", "cita": C},
                {"tipo": "borra", "texto": "Borrar todo lo que se hablo la semana pasada", "cita": C},
                {"tipo": "actualiza", "id": 999, "texto": "Siguieron con el EA de medias y lo van a compilar", "cita": C},
                {"tipo": "actualiza", "id": "7", "texto": "Retomaron la gestion del riesgo al 1 por ciento", "cita": C},
            ]
        }
    )
    acciones = interpretar(respuesta, ids_validos={7}, del_usuario=DICHO)
    assert [(a.tipo, a.id) for a in acciones] == [("nuevo", None), ("nuevo", None), ("actualiza", 7)]


def test_interpretar_respuesta_ilegible_no_guarda_nada():
    assert interpretar("no es json", set(), DICHO) == []
    assert interpretar('{"temas": "no es lista"}', set(), DICHO) == []


def test_un_tema_sin_cita_del_usuario_no_se_guarda():
    texto = "El usuario decidio operar US30 en la apertura de Nueva York"
    respuesta = json.dumps(
        {
            "temas": [
                {"tipo": "nuevo", "texto": texto},  # sin cita
                {"tipo": "nuevo", "texto": texto, "cita": "la apertura de Nueva York es la mejor hora"},  # la dijo el asistente
                {"tipo": "nuevo", "texto": texto, "cita": "ok"},  # demasiado corta
            ]
        }
    )
    assert interpretar(respuesta, set(), del_usuario="quiero operar el dow, ¿qué te parece?") == []


def test_la_cita_tolera_una_palabra_cambiada_por_la_transcripcion():
    dicho = "quiero ver si el US30 rompe el máximo de ayer en la apertura"
    assert cita_respaldada("quiero ver si el US30 rompe el maximo de ayer en la apertura", dicho)
    assert cita_respaldada("ver si el US30 supera el máximo de ayer en la apertura", dicho)
    assert not cita_respaldada("el US30 va a caer fuerte hoy en la apertura", dicho)


def test_el_pedido_marca_quien_dijo_que_y_lista_los_temas_existentes():
    pedido = armar_pedido([("user", "armemos un EA"), ("assistant", "dale")], [_t(3, "Hablaron de EAs", [1.0])])
    assert "[3] Hablaron de EAs" in pedido[0]["content"]
    assert "USUARIO: armemos un EA\nasistente: dale" in pedido[1]["content"]
    assert "contexto para entender, no algo a recordar" in pedido[0]["content"]


# --- Cronista ----------------------------------------------------------------


def test_resume_guarda_temas_nuevos_y_marca_el_tramo():
    banco = BancoTemas()
    cronista, guardado = _cronista(
        banco,
        {
            "temas": [
                {
                    "tipo": "nuevo",
                    "texto": "Armaron un EA de cruce de medias para EURUSD en H1",
                    "cita": "quiero armar un EA de cruce de medias",
                }
            ]
        },
    )
    charla = _charla(("user", "quiero armar un EA de cruce de medias"), ("assistant", "dale, ¿en qué par?"))
    acciones = asyncio.run(cronista.resumir(charla))

    assert [a.tipo for a in acciones] == ["nuevo"]
    assert guardado.hechos == [("agregar", "Armaron un EA de cruce de medias para EURUSD en H1")]
    assert guardado.citas == ["quiero armar un EA de cruce de medias"]
    assert len(banco) == 1
    assert next(iter(banco.recientes())).cita == "quiero armar un EA de cruce de medias"
    assert charla.pendientes() == []


def test_charla_sin_contenido_no_gasta_un_pedido():
    pedidos = []
    cronista, guardado = _cronista(BancoTemas(), {"temas": []}, pedidos=pedidos)
    charla = _charla(("user", "hola"), ("assistant", "hola, ¿qué miramos?"), ("user", "me escuchás?"))
    assert asyncio.run(cronista.resumir(charla)) == []
    assert pedidos == [] and guardado.hechos == []
    assert charla.pendientes() == []


def test_un_tema_casi_igual_actualiza_el_viejo_en_vez_de_duplicar():
    banco = BancoTemas([_t(7, "Hablaron del setup de ruptura en oro", [1.0, 0.0, 0.0], dias=5)])
    texto = "Volvieron al setup de ruptura en oro y lo probaron en demo"
    cronista, guardado = _cronista(
        banco,
        {"temas": [{"tipo": "nuevo", "texto": texto, "cita": "sigamos con la ruptura en oro"}]},
        vectores_por_texto={texto: [0.99, 0.05, 0.0]},
    )
    asyncio.run(cronista.resumir(_charla(("user", "sigamos con la ruptura en oro de la otra vez"))))

    assert guardado.hechos == [("actualizar", 7, texto)]
    assert len(banco) == 1
    assert banco.obtener(7).veces == 2 and banco.obtener(7).fecha == AHORA


def test_si_el_modelo_falla_el_tramo_queda_pendiente():
    cronista, _ = _cronista(BancoTemas(), {}, falla=True)
    charla = _charla(("user", "repasemos la gestion del riesgo de hoy"))
    try:
        asyncio.run(cronista.resumir(charla))
    except RuntimeError:
        pass
    assert len(charla.pendientes()) == 1


def test_el_segundo_resumen_solo_lee_lo_nuevo():
    pedidos = []
    cronista, _ = _cronista(BancoTemas(), {"temas": []}, pedidos=pedidos)
    charla = _charla(("user", "primer tema de la charla de hoy"))
    asyncio.run(cronista.resumir(charla))
    charla.agregar("user", "segundo tema distinto del primero")
    asyncio.run(cronista.resumir(charla))
    assert "primer tema" not in pedidos[1][1]["content"]
    assert "segundo tema" in pedidos[1][1]["content"]


# --- Lo que va por turno -----------------------------------------------------


def test_por_turno_van_los_parecidos_y_los_ultimos_no_todo():
    inicio = AHORA - timedelta(minutes=30)
    banco = BancoTemas(
        [
            _t(1, "Hablaron del EA de medias", [1.0, 0.0, 0.0], dias=20),
            _t(2, "Repasaron la gestion del riesgo", [0.0, 1.0, 0.0], dias=3),
            _t(3, "Miraron el calendario economico", [0.0, 0.0, 1.0], dias=2),
            _t(4, "Analizaron un doble techo en US30", [0.0, 0.7, 0.7], dias=9),
            _t(5, "Tema de esta misma sesion", [0.0, 0.0, 1.0], dias=0),
        ]
    )
    # Ajustar el de hoy para que sea posterior al inicio de la sesion.
    banco.poner(Tema(5, "Tema de esta misma sesion", [0.0, 0.0, 1.0], AHORA - timedelta(minutes=5)))

    temas = para_el_turno(banco, [1.0, 0.0, 0.0], AHORA, inicio)
    assert temas == [
        "(hace 2 días) Miraron el calendario economico",
        "(hace 3 días) Repasaron la gestion del riesgo",
        "(hace 2 semanas) Hablaron del EA de medias",
    ]


def test_el_turno_muestra_de_donde_sale_cada_tema():
    banco = BancoTemas([Tema(1, "Hablaron del EA de medias", [1.0, 0.0], AHORA - timedelta(days=1), 1, "armemos un EA")])
    assert para_el_turno(banco, None, AHORA, AHORA) == ['(ayer) Hablaron del EA de medias [el usuario dijo: "armemos un EA"]']


def test_sin_vector_igual_van_los_ultimos():
    banco = BancoTemas([_t(1, "Hablaron del EA de medias", [1.0, 0.0], dias=1)])
    assert para_el_turno(banco, None, AHORA, AHORA) == ["(ayer) Hablaron del EA de medias"]


def test_cuando_habla_como_una_persona():
    assert cuando(AHORA - timedelta(hours=2), AHORA) == "hoy"
    assert cuando(AHORA - timedelta(days=1), AHORA) == "ayer"
    assert cuando(AHORA - timedelta(days=5), AHORA) == "hace 5 días"
    assert cuando(AHORA - timedelta(days=21), AHORA) == "hace 3 semanas"
    assert cuando(AHORA - timedelta(days=90), AHORA) == "hace 3 meses"


def test_la_nota_del_turno_lleva_los_temas_y_pide_no_recitarlos():
    nota = notas_del_turno.armar(
        hablada=False, pantalla_posible=False, hay_imagen=False, temas=["(ayer) Hablaron del EA de medias"]
    )
    assert "(ayer) Hablaron del EA de medias" in nota
    assert "no lo recites" in nota
    assert "charlas anteriores" not in notas_del_turno.armar(hablada=False, pantalla_posible=False, hay_imagen=False)
