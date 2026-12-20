-- Retroceso de ESQUEMA (src/motor_de_voz/memoria_herramientas.py), 2026-12-20.
-- Borra la tabla de herramientas de la memoria vectorial. No borra datos de
-- nadie: son las fichas de las herramientas con su vector, y el motor las
-- vuelve a calcular y guardar solas al arrancar. La extension `vector` se deja:
-- la usan los recuerdos y los temas.
DROP TABLE IF EXISTS herramientas;
