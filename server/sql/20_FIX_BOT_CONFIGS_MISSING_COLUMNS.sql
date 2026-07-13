-- ============================================================
-- 20_FIX_BOT_CONFIGS_MISSING_COLUMNS.sql
-- Hallazgo del 13 julio 2026: la tabla `bot_configs` en producción solo
-- tenía 5 columnas (id, instance_id, voice_enabled, hot_lead_criteria,
-- created_at) -- le faltaban TODAS las que el wizard necesita para
-- guardar el prompt/personalidad de un bot nuevo
-- (server/routes/leadsAndBroadcast.js, POST /bots y PUT /bots/:id).
--
-- Efecto real: el INSERT de `bot_configs` en POST /bots fallaba
-- COMPLETO (no solo el campo del prompt) porque Postgrest rechaza el
-- insert entero si cualquier columna no existe -- quedaba silenciado
-- por un try/catch con solo un console.warn. Resultado: NINGÚN bot
-- creado por el wizard tenía nunca una fila real en bot_configs, así
-- que `instanceLoader.js` siempre caía en "no bot config found" y usaba
-- el prompt de demo de ALEX IO, sin importar qué prompt real hubiera
-- escrito el dueño en el wizard.
--
-- El UPDATE (PUT /bots/:id) ya tenía un retry defensivo que borra
-- automáticamente columnas faltantes de a una y reintenta -- por eso
-- editar un bot YA EXISTENTE no fallaba tan visiblemente, solo perdía
-- en silencio los campos sin columna real.
--
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS bot_name TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS custom_prompt TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS constitution TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS conversation_structure TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS conversion_goal TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS cta_link TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS demo_mode BOOLEAN DEFAULT false;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS provider TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS voice_provider TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS discord_token TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS tiktok_token TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS tiktok_seller_id TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS manychat_token TEXT;
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_bot_configs_tenant ON public.bot_configs (tenant_id);

-- ✅ DONE.
