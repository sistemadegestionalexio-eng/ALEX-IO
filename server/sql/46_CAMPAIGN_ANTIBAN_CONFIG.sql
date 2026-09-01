-- 1 sep 2026 -- Campañas de Growth: tiempos de envío configurables +
-- warm-up escalonado para líneas de WhatsApp nuevas/frías (pedido
-- explícito del dueño: "si tiene una linea fria la recomendacion es cada
-- 20 minutos, luego a 10, y asi hasta llegar al minuto").
--
-- `warmup_messages_sent` vive en whatsapp_sessions (por instancia/línea,
-- no por campaña) -- un warm-up real es sobre el historial del número, no
-- se reinicia con cada campaña nueva. `campaign_delay_config` vive en
-- business_settings (por tenant), mismo patrón JSONB-override ya usado
-- por followup_rules_overrides (sección 91 de CLAUDE.md) -- solo las
-- claves presentes pisan los defaults, que viven en código
-- (campaignQueueService.js), no en la fila.

ALTER TABLE whatsapp_sessions
  ADD COLUMN IF NOT EXISTS warmup_messages_sent INTEGER NOT NULL DEFAULT 0;

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS campaign_delay_config JSONB NOT NULL DEFAULT '{}'::jsonb;
