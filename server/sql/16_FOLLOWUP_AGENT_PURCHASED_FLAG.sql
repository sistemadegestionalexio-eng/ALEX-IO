-- ============================================================
-- 16_FOLLOWUP_AGENT_PURCHASED_FLAG.sql
-- Gatea el agente de seguimiento (sección 22/26 de CLAUDE.md) como el
-- upsell pago que ya se decidió que es (sección 11): Starter +$19/mes,
-- Pro +$39/mes, Enterprise incluido gratis. Hasta ahora
-- `followup_agent_enabled` mezclaba "lo compró" con "está prendido" en
-- un solo booleano -- esta columna separa "¿tiene derecho a usarlo?" de
-- "¿lo tiene prendido ahora mismo?".
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

-- No hay cobro de addons automatizado todavía (ver CLAUDE.md sección 11),
-- así que esto lo prende el SuperAdmin a mano por tenant cuando el
-- cliente paga el addon. Default false: nadie lo tiene hasta que se
-- confirme el pago.
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS followup_agent_purchased BOOLEAN DEFAULT false;

-- ✅ DONE.
