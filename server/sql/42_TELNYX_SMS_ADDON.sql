-- ============================================================
-- ALEX IO V5: Addon pago para Telnyx SMS/WhatsApp -- compra real de número
-- ============================================================
-- 21 agosto 2026: la activación de 1 click de Telnyx (routes/saas.js,
-- POST /channels/telnyx/activate) nunca compraba ningún número real -- solo
-- marcaba un flag decorativo. Se reemplazó por una compra real vía API
-- (telnyxSmsProvisioning.js), que tiene costo real de cuenta en cada
-- activación -- por eso necesita su propio gate de addon pago, mismo
-- patrón exacto ya usado por voice_agent_purchased (migración 39) y
-- campaigns_purchased (migración 18): Enterprise lo puede tener incluido a
-- criterio de negocio, el resto lo prende el SuperAdmin a mano
-- (POST /api/superadmin/set-addon) hasta que exista billing de addons
-- automatizado.

ALTER TABLE public.business_settings
    ADD COLUMN IF NOT EXISTS telnyx_sms_purchased BOOLEAN DEFAULT false;
