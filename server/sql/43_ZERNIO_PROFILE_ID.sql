-- 43_ZERNIO_PROFILE_ID.sql
-- Conector Zernio (WhatsApp/Instagram/Facebook vía BSP unificado, ver
-- server/utils/zernioConnect.js). Cada tenant necesita su propio "profile"
-- dentro de la única cuenta Zernio de ALEX IO -- se crea una sola vez
-- (POST /v1/profiles) y se persiste acá para reusarlo en cualquier
-- plataforma que el tenant conecte después.
--
-- Aditiva, segura de correr más de una vez.

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS zernio_profile_id TEXT;
