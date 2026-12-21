from motor_de_voz.afirmaciones import Vigia, afirma_sin_respaldo


def test_detecta_lo_que_dice_haber_hecho():
    assert afirma_sin_respaldo("Listo, generé y compilé el bot PruebaHorario2.")
    assert afirma_sin_respaldo("Probé con US30 y pasa lo mismo.")
    assert afirma_sin_respaldo("Ya quedó compilado.")


def test_no_confunde_ofertas_ni_preguntas():
    assert afirma_sin_respaldo("¿Querés que lo genere ahora?") is None
    assert afirma_sin_respaldo("Si querés, lo compilo y lo pruebo.") is None
    assert afirma_sin_respaldo("Voy a generar el bot.") is None
    assert afirma_sin_respaldo("El US30 está en cuarenta y ocho mil.") is None


def test_corrige_una_vez_por_turno_y_solo_sin_herramientas():
    v = Vigia()
    v.mensaje_de_la_persona()
    assert v.revisar("Generé el bot.") is not None
    assert v.revisar("Generé el bot.") is None  # no entra en bucle
    v.mensaje_de_la_persona()
    v.herramientas(1)
    assert v.revisar("Generé el bot.") is None
