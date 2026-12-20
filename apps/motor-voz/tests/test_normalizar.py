"""Numeros que el TTS tiene que poder decir.

Los de `test_lo_que_se_escucho_mal` salieron de la respuesta real del
2026-12-14 (saldo, ticket y take profit de MT5): la voz los leia partidos y
no se entendia nada.
"""

from __future__ import annotations

import asyncio

import pytest

from motor_de_voz.normalizar import normalizar, numero_en_palabras
from motor_de_voz.transformaciones import normalizar_para_voz


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        ("101 461,80 USD", "ciento un mil cuatrocientos sesenta y uno coma ochenta dólares"),
        ("TP 48348,01", "TP cuarenta y ocho mil trescientos cuarenta y ocho coma cero uno"),
        ("beneficio 1 693,74", "beneficio mil seiscientos noventa y tres coma setenta y cuatro"),
        (
            "ticket 604420439",
            "ticket seiscientos cuatro millones cuatrocientos veinte mil cuatrocientos treinta y nueve",
        ),
    ],
)
def test_lo_que_se_escucho_mal(texto: str, esperado: str) -> None:
    assert normalizar(texto) == esperado


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        ("1.500", "mil quinientos"),
        ("1,500", "mil quinientos"),
        ("1.234.567", "un millón doscientos treinta y cuatro mil quinientos sesenta y siete"),
        ("101.461,80", "ciento un mil cuatrocientos sesenta y uno coma ochenta"),
        ("101,461.80", "ciento un mil cuatrocientos sesenta y uno coma ochenta"),
        ("1.0850", "uno coma cero ochocientos cincuenta"),
        ("0.500", "cero coma quinientos"),
        ("48.5%", "cuarenta y ocho coma cinco por ciento"),
        ("2 velas", "dos velas"),
        # Lote y ticket seguidos: no son un solo numero con miles.
        ("SELL 10 604420439", "SELL diez " + numero_en_palabras(604420439)),
        ("14:30", "catorce y media"),
        ("us30.cash", "us treinta.cash"),
        ("cerró en 1.500.", "cerró en mil quinientos."),
    ],
)
def test_numeros(texto: str, esperado: str) -> None:
    assert normalizar(texto) == esperado


@pytest.mark.parametrize(
    ("n", "esperado"),
    [
        (21_000, "veintiún mil"),
        (31_000, "treinta y un mil"),
        (1_000_000, "un millón"),
        (2_000_001, "dos millones uno"),
        (21_000_000, "veintiún millones"),
    ],
)
def test_numero_en_palabras_grandes(n: int, esperado: str) -> None:
    assert numero_en_palabras(n) == esperado


async def _juntar(pedazos: list[str]) -> str:
    async def fuente():
        for p in pedazos:
            yield p

    return "".join([s async for s in normalizar_para_voz(fuente())])


def test_no_corta_la_frase_en_el_punto_decimal() -> None:
    # El LLM manda el texto en pedazos: "48348." en uno y "01" en el
    # siguiente. Cortando la frase en ese punto, cada mitad se leia aparte.
    dicho = asyncio.run(_juntar(["El TP está en 48348", ".", "01 dólares. Listo"]))
    # "TP" se dice "take profit" desde el 20/12/2026 (voseo.py).
    assert dicho == (
        "El take profit está en cuarenta y ocho mil trescientos cuarenta y ocho coma cero uno "
        "dólares. Listo"
    )


def test_corta_igual_al_final_de_cada_frase() -> None:
    dicho = asyncio.run(_juntar(["Hola. ", "Todo bien? Sí"]))
    assert dicho == "Hola. Todo bien? Sí"
