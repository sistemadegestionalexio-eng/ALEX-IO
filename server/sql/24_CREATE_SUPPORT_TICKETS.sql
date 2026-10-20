-- ============================================================
-- 24_CREATE_SUPPORT_TICKETS.sql
-- Crea la tabla support_tickets, confirmada como INEXISTENTE en la base
-- real de producción (verificado 18 julio 2026: PGRST205 "Could not
-- find the table 'public.support_tickets' in the schema cache"). Sin
-- esta tabla, POST /api/saas/support/ask (server/routes/saas.js) fallaba
-- en silencio cada vez que intentaba escalar una consulta a un ticket
-- humano (el error solo se logueaba, nunca se le mostraba al usuario), y
-- GET /api/superadmin/support-tickets siempre devolvía lista vacía por
-- su propio fallback defensivo. Columnas alineadas exactamente con lo
-- que ya insertan/leen esos dos archivos -- no hay que tocar código de
-- rutas para que empiecen a funcionar, solo crear la tabla. Ejecutar en
-- Supabase Dashboard -> SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.support_tickets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL,
    partner_id  TEXT,
    subject     TEXT NOT NULL,
    message     TEXT NOT NULL,
    priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
    created_at  TIMESTAMPTZ DEFAULT NOW(),
    updated_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON public.support_tickets (status, created_at);
CREATE INDEX IF NOT EXISTS idx_support_tickets_tenant ON public.support_tickets (tenant_id);

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'support_tickets') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.support_tickets FOR ALL TO service_role USING (true);
    END IF;
END $$;

-- ✅ DONE.
