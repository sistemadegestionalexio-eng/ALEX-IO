-- 54_SUPPORT_CALL_LOG.sql
--
-- Modo "soporte técnico" del Agente de Voz entrante (ver plan en
-- elegant-pondering-babbage.md). Tabla PROPIA, no una extensión de
-- `dialer_call_log` -- esa tiene un CHECK de script_type limitado a
-- ('sales','collections') y asume una sola llamada por fila; un ticket de
-- soporte puede necesitar más de una llamada antes de resolverse. 100%
-- aditiva.

CREATE TABLE IF NOT EXISTS support_call_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    phone TEXT,
    call_control_id TEXT,
    outcome JSONB,
    resolved BOOLEAN,
    transferred_to_human BOOLEAN DEFAULT false,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_call_log_tenant ON support_call_log(tenant_id, created_at DESC);
ALTER TABLE support_call_log ENABLE ROW LEVEL SECURITY;
