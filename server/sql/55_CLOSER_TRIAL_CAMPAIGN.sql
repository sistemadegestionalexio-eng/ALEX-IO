-- 55_CLOSER_TRIAL_CAMPAIGN.sql
-- 11 septiembre 2026
--
-- Rediseño del embudo "Plan Closer" (ver CLAUDE.md, plan aprobado): el
-- dueño hace su propia campaña de ads/WhatsApp invitando a probar ALEX IO
-- gratis. El prospecto completa el registro verificado por WhatsApp
-- (secciones 55-60 de CLAUDE.md, ya construido) marcando que viene de
-- una campaña de prueba (`pending_signups.closer_trial`) -- al crear la
-- cuenta, se le activa `closer_mode_enabled` automáticamente, sin pasar
-- por SuperAdmin.
--
-- El límite gratis de Modo Closer pasa de "2.000 leads acumulados"
-- (closer_free_leads_used/CLOSER_FREE_LEAD_CAP, sección 128) a
-- EXACTAMENTE 1 CAMPAÑA por registro, sin importar el tamaño --
-- `closer_free_campaign_used` es el único campo nuevo que decide el
-- gate; los campos viejos se conservan solo como dato histórico/
-- analítico (ver leadsAndBroadcast.js POST /broadcast).
--
-- 100% aditiva, no toca ninguna fila existente.

ALTER TABLE pending_signups
    ADD COLUMN IF NOT EXISTS closer_trial BOOLEAN DEFAULT false;

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS closer_free_campaign_used BOOLEAN DEFAULT false;
