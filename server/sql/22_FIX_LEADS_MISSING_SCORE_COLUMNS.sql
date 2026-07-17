-- ============================================================
-- 22_FIX_LEADS_MISSING_SCORE_COLUMNS.sql
--
-- BUG CRÍTICO (17 julio 2026, continuación de 21_FIX_LEADS_UPSERT_
-- MISSING_CONSTRAINT.sql): después de agregar la restricción UNIQUE
-- faltante, se probó processLeadAsync() contra una conversación real
-- (bot "DR MIGUEL ANGEL LOPEZ") y apareció un SEGUNDO error, distinto:
--
--   Could not find the 'score_grade' column of 'leads' in the schema cache
--
-- Causa: crm_schema.sql define `score_grade TEXT` y
-- `score_signals JSONB DEFAULT '[]'` como parte de su
-- `CREATE TABLE IF NOT EXISTS leads (...)` -- pero la tabla `leads` real
-- ya existía (creada por una migración distinta y anterior, sin esas 2
-- columnas), así que ese `CREATE TABLE IF NOT EXISTS` nunca hizo nada:
-- Postgres ve que la tabla ya existe y omite la sentencia completa,
-- columnas nuevas incluidas. Confirmado contra producción real: de las
-- 13 columnas que usa el upsert de leadProcessor.js, exactamente estas
-- 2 faltan, las otras 11 sí existen.
--
-- Resultado: leadProcessor.js's .upsert() seguía fallando incluso
-- después del fix de la restricción UNIQUE -- este es el bug que
-- realmente completaba la cadena rota de "no llega nada a CRM".
-- ============================================================

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS score_grade TEXT;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS score_signals JSONB DEFAULT '[]';

-- ✅ DONE.
