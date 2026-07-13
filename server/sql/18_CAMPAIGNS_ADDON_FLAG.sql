-- ============================================================
-- 18_CAMPAIGNS_ADDON_FLAG.sql
-- Gatea "Campañas de Growth" (broadcast masivo) como addon pago aparte,
-- mismo patrón que el agente de seguimiento (ver
-- 16_FOLLOWUP_AGENT_PURCHASED_FLAG.sql): Enterprise lo tiene incluido
-- automáticamente (server/services/addonAccess.js), Starter/Pro necesitan
-- este flag prendido a mano por el SuperAdmin (no hay billing de addons
-- automatizado todavía). Antes esto no tenía NINGÚN gating -- cualquier
-- tenant, incluido uno FREE recién registrado, podía mandar broadcast
-- masivo gratis (hallazgo del 13 julio 2026).
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS campaigns_purchased BOOLEAN DEFAULT false;

-- ✅ DONE.
