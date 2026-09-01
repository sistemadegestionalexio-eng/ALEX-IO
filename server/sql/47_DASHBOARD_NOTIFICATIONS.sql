-- 1 sep 2026 -- Campana de notificaciones en el dashboard (pedido del
-- dueño tras revisar el hueco de aprobación del aprendizaje continuo,
-- sección 65 de CLAUDE.md: quería visibilidad de qué aprendió el bot,
-- cuántos leads contactó, y el seguimiento -- en vez de tener que entrar
-- a buscarlo en cada panel).
--
-- Genérica desde el día uno (3 productores reales: pattern_learned,
-- followup_digest, campaign_finished) -- el campo `type` deja la puerta
-- abierta para sumar más sin tocar el esquema. Sin políticas de RLS para
-- anon/authenticated, mismo criterio que el resto de las tablas de
-- auditoría/notificación interna de este proyecto (solo accesible vía
-- supabaseAdmin).

CREATE TABLE IF NOT EXISTS dashboard_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    type TEXT NOT NULL,       -- 'pattern_learned' | 'followup_digest' | 'campaign_finished'
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    link TEXT,                -- ruta del dashboard a la que navega al hacer click (opcional)
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dashboard_notifications_tenant ON dashboard_notifications (tenant_id, created_at DESC);

ALTER TABLE dashboard_notifications ENABLE ROW LEVEL SECURITY;
