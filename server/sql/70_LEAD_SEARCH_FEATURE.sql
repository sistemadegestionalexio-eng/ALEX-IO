-- 70_LEAD_SEARCH_FEATURE.sql -- 21 octubre 2026
-- Buscador de Leads (negocios locales vía Google Places API / perfiles
-- profesionales vía Apify-LinkedIn) -- feature de plan PRO/ENTERPRISE
-- (ver server/utils/leadSearchGate.js), con 50 leads gratis de por vida
-- por tenant. El uso pago reusa `users.campaign_credits_balance`, que ya
-- existe (misma moneda que las campañas de Growth) -- no hace falta
-- ninguna columna nueva para eso, solo el contador de la cuota gratis.
ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS lead_search_free_leads_used INTEGER NOT NULL DEFAULT 0;
