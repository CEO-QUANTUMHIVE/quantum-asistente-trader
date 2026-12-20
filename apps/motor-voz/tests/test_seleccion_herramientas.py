import asyncio
import types

from motor_de_voz import memoria_herramientas as mh
from motor_de_voz import seleccion_herramientas as sh


def _tool(nombre, descripcion):
    return types.SimpleNamespace(id=nombre, info=types.SimpleNamespace(name=nombre, description=descripcion))


TOOLS = [
    _tool("trader_estado_mt5", "Consulta el puente de MetaTrader 5"),
    _tool("trader_mt5", "Lee precios y velas de MetaTrader 5"),
    _tool("trader_generar_ea", "Crea un bot Expert Advisor para MetaTrader 5 y lo compila"),
    _tool("trader_probar_ea", "Prueba un bot en el probador de estrategias, backtest de un año"),
    _tool("trader_fabrica", "Fabrica de estrategias: la IA propone y filtra estrategias, sinteticos"),
    _tool("trader_dibujar_nivel", "Dibuja un nivel horizontal en el grafico de TradingView"),
    _tool("trader_preparar_orden", "Prepara una orden de compra o venta con stop loss y take profit"),
    _tool("trader_cerrar_posicion", "Cierra una posicion abierta"),
    _tool("trader_buscar_herramientas", "Busca herramientas"),
]


class _Vectorizador:
    """Vectores falsos por palabras clave: alcanza para probar el armado."""

    CLAVES = ("bot", "probador", "fabrica", "dibuja", "orden", "precio", "posicion")

    async def vectores(self, textos):
        return [self._v(t) for t in textos]

    def _v(self, texto):
        t = texto.lower()
        return [1.0 if c in t else 0.0 for c in self.CLAVES] + [0.1]


def _indice():
    return asyncio.run(mh.cargar(TOOLS, _Vectorizador()))


def _nombres(tools):
    return {t.id for t in tools}


def test_sin_indice_elige_por_grupos_y_el_nucleo_va_siempre():
    s = sh.Seleccion(todas=False)
    elegidas = _nombres(s.elegir(TOOLS, "armame un bot de ruptura"))
    assert "trader_generar_ea" in elegidas and "trader_estado_mt5" in elegidas
    assert "trader_dibujar_nivel" not in elegidas


def test_con_indice_busca_por_vector_y_palabras():
    s = sh.Seleccion(todas=False, por_turno=2)
    s.indice = _indice()
    v = _Vectorizador()._v("dibuja un nivel")
    elegidas = _nombres(s.elegir(TOOLS, "dibujame un nivel en el grafico", vector=v))
    assert "trader_dibujar_nivel" in elegidas
    assert "trader_generar_ea" not in elegidas
    # El turno siguiente ("dale") conserva lo del anterior.
    assert "trader_dibujar_nivel" in _nombres(s.elegir(TOOLS, "dale", vector=[0.0] * 7 + [0.1]))


def test_buscar_herramientas_las_deja_para_la_sesion():
    s = sh.Seleccion(todas=False, por_turno=2)
    s.indice = _indice()
    s.sumar(s.buscar("fabrica de estrategias", _Vectorizador()._v("fabrica"), k=1))
    for texto in ("hola", "como va", "otra cosa"):
        elegidas = _nombres(s.elegir(TOOLS, texto, vector=[0.0] * 7 + [0.1]))
    assert "trader_fabrica" in elegidas


def test_todas_si_se_pide():
    assert len(sh.Seleccion(todas=True).elegir(TOOLS, "x")) == len(TOOLS)


def test_ficha_y_hash_estables():
    f = mh.ficha_de(TOOLS[2])
    assert f.startswith("generar ea:") and mh.hash_de(f) == mh.hash_de(f)


def test_estrategias_con_tope():
    from motor_de_voz.memoria_racional import bloque_estrategias

    estrategias = [{"nombre": f"E{i}", "descripcion": "x" * 1000} for i in range(20)]
    bloque = bloque_estrategias(estrategias)
    assert bloque.count("\n- E") == 8 and "Tambien: E8" in bloque and len(bloque) < 3500


def test_temas_por_palabras_en_comun():
    from datetime import UTC, datetime

    from motor_de_voz.episodios import BancoTemas, Tema

    t = Tema(1, "Armaron BollingerRebote en US30 M5", [0.0, 1.0], datetime(2026, 12, 19, tzinfo=UTC), 1, "")
    otro = Tema(2, "Hablaron del calendario economico", [0.0, 1.0], datetime(2026, 12, 19, tzinfo=UTC), 1, "")
    banco = BancoTemas([t, otro])
    # Vector flojo (0,41 en la PC): con la palabra en comun entra.
    elegidos = banco.relacionados("como iba el bot de Bollinger", [0.912, 0.41])
    assert [x.id for x, _ in elegidos] == [1]


def test_como_me_fue_trae_la_bitacora_aunque_el_vector_no_la_encuentre():
    tools = TOOLS + [_tool("trader_bitacora", "Calendario de dias ganadores y perdedores"),
                     _tool("trader_psicotrading", "Lectura emocional")]
    s = sh.Seleccion(todas=False, por_turno=2)
    s.indice = asyncio.run(mh.cargar(tools, _Vectorizador()))
    elegidas = _nombres(s.elegir(tools, "¿cómo me fue esta semana?", vector=[0.0] * 7 + [0.1]))
    assert "trader_bitacora" in elegidas


def test_la_ficha_suma_como_lo_piden():
    assert "como me fue" in mh.ficha_de(_tool("trader_bitacora", "Calendario"))
