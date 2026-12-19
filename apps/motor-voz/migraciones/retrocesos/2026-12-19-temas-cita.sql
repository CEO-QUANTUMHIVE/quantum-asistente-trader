-- Retroceso de la columna `cita` de `temas` (episodios_neon.py), 2026-12-19.
-- Solo saca la cita; los temas quedan. Si se corre esto, volver tambien el
-- codigo a antes de la cita: ESQUEMA_TEMAS la agrega de nuevo al arrancar.
ALTER TABLE temas DROP COLUMN IF EXISTS cita;
