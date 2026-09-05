-- 50_CLOSER_CAMPAIGN_BILLING.sql
-- 2 septiembre 2026
--
-- Modelo de negocio confirmado por el dueño para "Plan Closer" (sección
-- 128 de CLAUDE.md): hasta 2.000 leads gratis (cumulativo, no por
-- campaña), después $19 por campaña (pase pago, flat -- no se mide por
-- lead) o el closer se convierte en afiliado (POST /api/partners/apply,
-- ya existente). Al tocar el paywall, se le pide teléfono + email de
-- contacto para que el dueño pueda hacer seguimiento comercial -- se
-- guarda sin importar qué camino elija después.

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS closer_free_leads_used INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS closer_paid_campaign_credits INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS closer_contact_phone TEXT,
    ADD COLUMN IF NOT EXISTS closer_contact_email TEXT;
