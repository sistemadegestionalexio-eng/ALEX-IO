-- ============================================================
-- 72_OFFICIAL_CHANNEL_DAILY_CAP.sql -- 22 octubre 2026
--
-- Guardrail real contra el sistema de "messaging tiers" de Meta para
-- WhatsApp Business Platform (confirmado contra developers.facebook.com,
-- no inventado): toda cuenta nueva arranca en 250 clientes ÚNICOS por
-- período móvil de 24hs, compartido a nivel de portfolio de negocio.
-- Pasarse ese límite de verdad puede bajar la quality rating del número
-- y restringir el envío -- el pedido explícito del dueño fue tener esto
-- parametrizado en el código ANTES de terminar de cargar credenciales
-- reales de Meta/YCloud, para no quemar el número desde el primer día.
--
-- `official_channel_daily_cap` default 200 -- margen de seguridad real
-- bajo el límite real de 250 (no se pone el tope justo al límite, para
-- dejar lugar a mensajes de servicio al cliente que también puedan
-- contar, y para no quedar pegado al borde exacto donde Meta corta).
-- Subible por tenant a medida que confirmen en su propio WhatsApp
-- Manager que ya escalaron de tier (2.000 / 10.000 / 100.000).
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS official_channel_daily_cap INTEGER NOT NULL DEFAULT 200;

-- ✅ DONE. Verificar con:
--   SELECT tenant_id, official_channel_daily_cap FROM business_settings LIMIT 5;
