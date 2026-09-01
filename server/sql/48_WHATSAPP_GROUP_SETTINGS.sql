-- ============================================================
-- 48_WHATSAPP_GROUP_SETTINGS.sql
--
-- Feature nueva (1 septiembre 2026, pedido explícito del dueño): el bot
-- de WhatsApp (Baileys) puede participar en grupos -- responder cuando
-- lo @mencionan, compartir contenido propio de tanto en tanto, y avisar
-- (nunca expulsar) ante palabras prohibidas. Ver CLAUDE.md sección 125
-- y el plan en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md.
--
-- Una sola fila por (instance_id, group_jid) -- un bot puede estar en
-- varios grupos, cada uno con su propia configuración. Sin tabla de
-- warnings/auditoría aparte: bot_events (ya existente, ver
-- services/whatsapp/botTelemetry.js) cubre el rastro de cada acción.
-- ============================================================

CREATE TABLE IF NOT EXISTS whatsapp_group_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    instance_id TEXT NOT NULL,
    group_jid TEXT NOT NULL,
    group_subject TEXT,
    enabled BOOLEAN DEFAULT true,
    mention_qa_enabled BOOLEAN DEFAULT true,
    content_posting_enabled BOOLEAN DEFAULT false,
    content_post_cooldown_hours INT DEFAULT 24,
    last_content_post_at TIMESTAMPTZ,
    safety_net_enabled BOOLEAN DEFAULT true,
    banned_words TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(instance_id, group_jid)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_group_settings_tenant
    ON whatsapp_group_settings(tenant_id);

ALTER TABLE whatsapp_group_settings ENABLE ROW LEVEL SECURITY;

-- Flag de addon pago, mismo patrón exacto que voice_agent_purchased/
-- campaigns_purchased/followup_agent_purchased -- ver
-- services/addonAccess.js y VALID_ADDONS en routes/superadmin.js.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS whatsapp_groups_purchased BOOLEAN DEFAULT false;

-- ✅ DONE.
