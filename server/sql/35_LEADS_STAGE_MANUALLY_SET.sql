-- Migración 35: rediseño Kanban del CRM Pro Pipeline (ver
-- C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md y
-- CLAUDE.md, pedido explícito del dueño: tablero de 5 columnas con
-- drag & drop entre "Bandeja de entrada / Contactados / Fríos /
-- Calientes / Agendó llamada", moviéndose tanto por reclasificación
-- automática de IA (temperature) como por el dueño arrastrando la
-- tarjeta a mano.
--
-- `stage_manually_set` marca que un humano ya movió el lead a una
-- columna a propósito -- a partir de ahí, leadProcessor.js deja de
-- auto-mover el `stage` de ese lead según la temperature calculada por
-- IA (la mano del dueño siempre gana). 100% aditiva, default false no
-- cambia el comportamiento de ningún lead existente.
ALTER TABLE leads
    ADD COLUMN IF NOT EXISTS stage_manually_set BOOLEAN DEFAULT false;
