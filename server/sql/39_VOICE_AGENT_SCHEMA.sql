-- ============================================================
-- 39_VOICE_AGENT_SCHEMA.sql
-- Fase 2 de "Voz en tiempo real" (informe técnico + CLAUDE.md sección
-- 108) -- gatea el Agente de Voz (llamadas telefónicas reales vía Telnyx
-- Conversation Relay) como addon pago aparte, mismo patrón exacto que el
-- agente de seguimiento y campañas (16_FOLLOWUP_AGENT_PURCHASED_FLAG.sql,
-- 18_CAMPAIGNS_ADDON_FLAG.sql): Enterprise lo tiene incluido
-- automáticamente (server/services/addonAccess.js), Starter/Pro necesitan
-- este flag prendido a mano por el SuperAdmin (no hay billing de addons
-- automatizado todavía).
--
-- El número de teléfono y la conexión TeXML asignados a cada tenant NO
-- viven en una tabla nueva -- se guardan como una fila más de
-- whatsapp_sessions (provider='telnyx_voice', external_mapping_key=el
-- número E.164), mismo patrón ya establecido para TikTok/Discord/360dialog
-- (routes/saas.js, /channel-credentials) -- así el webhook entrante puede
-- resolver el tenant por el número "To" sin una tabla ni un camino de
-- resolución nuevos.
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS voice_agent_purchased BOOLEAN DEFAULT false;

-- ✅ DONE.
