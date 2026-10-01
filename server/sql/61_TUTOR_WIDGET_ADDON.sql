-- 61_TUTOR_WIDGET_ADDON.sql
-- 1 octubre 2026
--
-- El tutor de idiomas (y después el coach de entrevistas) pasa a ser "un
-- conector más" -- mismo criterio que whatsapp_groups_purchased/
-- outbound_dialer_purchased/etc: Enterprise lo tiene incluido, el resto
-- lo prende a mano el SuperAdmin vía el endpoint genérico
-- POST /api/superadmin/set-addon (VALID_ADDONS en routes/superadmin.js),
-- hasta que exista billing de addons automatizado.
--
-- 100% aditiva, no toca ninguna fila existente.

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS language_tutor_purchased BOOLEAN DEFAULT false;
