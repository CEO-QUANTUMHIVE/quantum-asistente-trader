"""El comite de dos cerebros: consenso, cerebro caido y orden habilitada."""

import asyncio

from motor_de_voz.comite import VIGENCIA_CONSENSO_S, Comite, Veredicto, consenso

ENV = {"COMITE_OPENAI_MODELO": "modelo-openai", "COMITE_OBLIGATORIO": "1"}


def cerebro(decision, falla=False):
    async def llamar(_simbolo, _contexto, modelo):
        if falla:
            raise RuntimeError("se cayo")
        return Veredicto(cerebro="x", modelo=modelo, decision=decision, confianza=0.7)

    return llamar


def test_hay_consenso_solo_si_los_dos_dicen_lo_mismo():
    comprar = Veredicto("a", "m", "comprar")
    assert consenso([comprar, Veredicto("b", "m", "comprar")]) == {"hay": True, "decision": "comprar"}
    assert consenso([comprar, Veredicto("b", "m", "vender")])["decision"] == "esperar"
    assert consenso([comprar, Veredicto.fallido("b", "m", "x")])["hay"] is False


def test_un_cerebro_caido_no_tira_el_comite_y_no_habilita():
    comite = Comite(ENV)
    r = asyncio.run(comite.deliberar("US30", "datos", {"anthropic": cerebro("comprar"), "openai": cerebro("comprar", falla=True)}))
    assert r["consenso"]["hay"] is False
    assert "se cayo" in r["veredictos"][1]["error"]
    assert comite.habilita("US30", "compra") is not None


def test_el_consenso_habilita_ese_lado_por_un_rato():
    comite = Comite(ENV)
    asyncio.run(comite.deliberar("us30", "datos", {"anthropic": cerebro("vender"), "openai": cerebro("vender")}))
    assert comite.habilita("US30", "venta") is None
    assert "no compra" in comite.habilita("US30", "compra")
    assert comite.habilita("US30", "venta", ahora=10**9 + VIGENCIA_CONSENSO_S) is not None


def test_sin_obligatorio_no_frena_y_sin_modelo_de_openai_lo_dice():
    comite = Comite({"ANTHROPIC_API_KEY": "k", "OPENAI_API_KEY": "k"})
    assert comite.habilita("US30", "compra") is None
    r = asyncio.run(comite.deliberar("US30", "datos", {"anthropic": cerebro("comprar"), "openai": cerebro("comprar")}))
    assert r["veredictos"][1]["error"] == "falta COMITE_OPENAI_MODELO"
    assert r["consenso"]["hay"] is False


def test_veredicto_desde_json_valida_la_decision():
    v = Veredicto.de_json("anthropic", "m", '{"decision": "comprar", "confianza": 2, "entrada": 1, "stop": null, "objetivo": null, "razones": ["r"], "contra": []}')
    assert v.decision == "comprar" and v.confianza == 1.0


def test_en_pausa_el_asistente_no_lo_conoce(monkeypatch):
    from motor_de_voz import herramientas_escritorio as he

    def nombres():
        return {t.info.name for t in he.para(None, "d", trader=True)}

    monkeypatch.setattr(he, "_COMITE", Comite({"LLM_PROVEEDOR": "groq"}))
    assert "trader_comite" not in nombres() and "trader_comite" not in he.instrucciones_trader()
    claves = {"ANTHROPIC_API_KEY": "k", "OPENAI_API_KEY": "k", "COMITE_OPENAI_MODELO": "m"}
    monkeypatch.setattr(he, "_COMITE", Comite(claves))
    assert "trader_comite" in nombres() and "trader_comite" in he.instrucciones_trader()
