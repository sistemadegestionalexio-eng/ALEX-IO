-- ============================================================
-- 21_FIX_LEADS_UPSERT_MISSING_CONSTRAINT.sql
--
-- BUG CRÍTICO (17 julio 2026): a la tabla `leads` le faltaba la
-- restricción UNIQUE en (tenant_id, remote_jid) que server/services/
-- leadProcessor.js necesita para su .upsert(..., {onConflict:
-- 'tenant_id,remote_jid'}). Sin esa restricción, Postgres rechaza
-- CUALQUIER intento de upsert con ese onConflict con el error
-- 42P10 (no unique or exclusion constraint matching ON CONFLICT
-- specification) -- confirmado real contra producción, con el
-- cliente admin (service_role) Y con el cliente anon, mismo error en
-- los dos casos. processLeadAsync() atrapa este error en un .catch()
-- silencioso (solo console.warn), así que ningún lead nuevo se guardó
-- NUNCA a través de este camino -- explica por qué la tabla `leads`
-- no tenía ninguna fila nueva en más de 40 días pese a conversaciones
-- reales activas.
--
-- Verificado antes de este fix: 0 filas duplicadas de
-- (tenant_id, remote_jid) en la tabla real -- seguro agregar la
-- restricción sin necesitar limpieza previa.
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'leads_tenant_id_remote_jid_key'
    ) THEN
        ALTER TABLE public.leads
            ADD CONSTRAINT leads_tenant_id_remote_jid_key UNIQUE (tenant_id, remote_jid);
    END IF;
END $$;

-- ✅ DONE.
