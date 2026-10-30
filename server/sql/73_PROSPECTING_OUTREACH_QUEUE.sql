-- ============================================================
-- 73_PROSPECTING_OUTREACH_QUEUE.sql
--
-- Fase 4 del plan de integración de Harvey (github.com/ethanplusai/harvey,
-- MIT): cola de aprobación para el primer contacto de la PROSPECCIÓN
-- PROPIA del dueño (encontrar negocios reales a quién venderle ALEX IO --
-- vía Sandalphon, Fase 1/Google Local Pack u OSM) -- nunca se manda un
-- email a un negocio sin que el dueño apruebe cada uno.
--
-- Mismo criterio exacto que `followup_approval_queue`
-- (14_FOLLOWUP_AGENT_SCHEMA.sql) y `moltbook_agent_queue`
-- (68_MOLTBOOK_AGENT_QUEUE.sql) -- cola con expiración, sin tabla de
-- auditoría aparte, aprobación vía link firmado por email
-- (server/utils/followupApprovalToken.js, mismo HMAC, `kind: 'prospecting'`
-- nuevo en el payload firmado, sin archivo nuevo).
--
-- A diferencia de followup_approval_queue, NO hay FK a `leads`/`appointments`
-- -- estos son negocios externos encontrados por Sandalphon, no clientes de
-- ningún tenant. Los datos del prospecto van directo en la fila.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.prospecting_outreach_queue (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source          TEXT NOT NULL CHECK (source IN ('google', 'osm', 'manual')),
    business_name   TEXT NOT NULL,
    email           TEXT NOT NULL,
    phone           TEXT,
    website         TEXT,
    city            TEXT,
    category        TEXT,
    draft_subject   TEXT NOT NULL,
    draft_message   TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'sent', 'expired', 'failed')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at     TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '72 hours'),
    error_message   TEXT
);

CREATE INDEX IF NOT EXISTS idx_prospecting_outreach_queue_status
    ON public.prospecting_outreach_queue (status, created_at);

-- Evita volver a contactar el mismo email dos veces (ni en la misma tanda
-- ni en una futura) -- un índice único parcial sobre emails ya enviados o
-- pendientes, no sobre toda la tabla (un rechazado/expirado sí se puede
-- reintentar más adelante con un mensaje distinto).
CREATE UNIQUE INDEX IF NOT EXISTS idx_prospecting_outreach_queue_email_active
    ON public.prospecting_outreach_queue (lower(email))
    WHERE status IN ('pending', 'approved', 'sent');

ALTER TABLE public.prospecting_outreach_queue ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito -- solo accesible vía supabaseAdmin (service_role),
-- mismo criterio que moltbook_agent_queue.
