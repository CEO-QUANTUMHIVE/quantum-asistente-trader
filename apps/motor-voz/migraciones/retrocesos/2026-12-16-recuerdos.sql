-- Retroceso de ESQUEMA_RECUERDOS (src/motor_de_voz/memoria.py), 2026-12-16.
-- Borra los recuerdos filtrados. La memoria vieja (mensajes, estrategias,
-- memoria_kv) no se toca. La extension `vector` se deja: otra tabla podria
-- usarla, y quitarla no devuelve nada.
-- Correr solo con orden explicita de Sergio: borra datos.
DROP INDEX IF EXISTS ix_recuerdos_vivos;
DROP TABLE IF EXISTS recuerdos;
