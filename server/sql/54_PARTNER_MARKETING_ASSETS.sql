-- 54_PARTNER_MARKETING_ASSETS.sql
-- 11 sep 2026
--
-- "Materiales de Marketing" para partners: catálogo de imágenes de oferta
-- que SOLO el SuperAdmin sube (decisión explícita del dueño, no cada
-- partner por su cuenta -- control de marca) -- cada partner las ve desde
-- su dashboard con SU propio link ya insertado en el texto para copiar.
-- El link en sí ya funciona (referral_code / /register?ref=...) -- esto
-- es solo el catálogo de imágenes, sin tocar el motor de atribución.
--
-- `caption_template` usa el placeholder literal {{link}} -- se reemplaza
-- por el link real de cada partner recién al servírselo (nunca se guarda
-- un link de un partner puntual acá, el catálogo es compartido).

CREATE TABLE IF NOT EXISTS marketing_assets (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title             TEXT NOT NULL,
    image_url         TEXT NOT NULL,
    caption_template  TEXT NOT NULL,
    active            BOOLEAN DEFAULT true,
    created_at        TIMESTAMPTZ DEFAULT NOW(),
    created_by        TEXT
);

CREATE INDEX IF NOT EXISTS idx_marketing_assets_active ON marketing_assets (active, created_at DESC);

ALTER TABLE marketing_assets ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated -- solo el backend (service_role)
-- la toca, mismo criterio que el resto de las tablas de este proyecto.
