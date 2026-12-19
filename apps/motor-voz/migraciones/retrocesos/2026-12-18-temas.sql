-- Retroceso de ESQUEMA_TEMAS (src/motor_de_voz/episodios_neon.py), 2026-12-18.
-- Borra los temas de las charlas. Recuerdos, estrategias, mensajes viejos y
-- memoria_kv no se tocan. La extension `vector` se deja: la usan los recuerdos.
-- Correr solo con orden explicita de Sergio: borra datos.
DROP INDEX IF EXISTS ix_temas_agente;
DROP TABLE IF EXISTS temas;
