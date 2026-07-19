-- ============================================================
-- 27_ADD_ONBOARDING_VIDEO_FLAG.sql
-- Video de bienvenida post-login (18 julio 2026): se muestra una sola
-- vez, en el primer login real, explicando cómo conectar WhatsApp vía
-- Baileys. Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS onboarding_video_seen_at TIMESTAMPTZ;

-- ✅ DONE.
