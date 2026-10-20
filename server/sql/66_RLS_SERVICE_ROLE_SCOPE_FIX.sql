-- ============================================================
-- 66_RLS_SERVICE_ROLE_SCOPE_FIX.sql
--
-- 🔴 HALLAZGO CRÍTICO (21 octubre 2026) -- auditoría de código de las
-- políticas RLS reales (CLAUDE.md sección 12/138, nunca ejecutada hasta
-- ahora porque siempre requirió acceso directo a la base, no solo código).
--
-- CONFIRMADO leyendo TODOS los archivos .sql del repo: 21 políticas
-- llamadas "Service Role full access..." usan `FOR ALL USING (true)`
-- (acceso total, sin condición) pero NINGUNA especifica `TO service_role`.
-- En Postgres, `CREATE POLICY` sin una cláusula `TO <rol>` aplica a
-- **PUBLIC** -- es decir, a CUALQUIER rol, incluido `anon` (la key pública
-- que viaja en cualquier bundle de frontend) y `authenticated`. El nombre
-- de la política ("Service Role full access") es un nombre, no una
-- restricción real -- Postgres no la limita a `service_role` solo porque
-- se llame así.
--
-- Esto NO es hipotético: es EXACTAMENTE el mismo patrón ya confirmado
-- explotable en producción para la tabla `leads` en la sección 49 de
-- CLAUDE.md ("se probó un INSERT y un UPDATE reales con la key anon... y
-- ambos pasaron sin ninguna autenticación, pudiendo escribir en el
-- tenant_id de cualquier tenant"). `leads` es una de las 21 tablas de
-- esta lista -- nunca se generalizó la revisión a las otras 20 hasta
-- ahora.
--
-- En varias de estas tablas (appointments/services/providers/
-- business_settings/appointment_booking_states/appointment_reminders) ya
-- existe ADEMÁS una política real de "Tenant isolation" (con una condición
-- de verdad, `tenant_id = auth.uid()::text OR ... jwt claims`) -- pero
-- Postgres combina políticas permisivas con OR: si CUALQUIERA de las
-- políticas aplicables dice `true`, la fila es visible/editable, sin
-- importar que la otra política sea estricta. La política de "Service
-- Role full access" sin `TO service_role` anula por completo la
-- protección de la política de "Tenant isolation" en la misma tabla.
--
-- Tablas afectadas (21): leads, services, providers, appointments,
-- business_settings, appointment_booking_states, appointment_reminders,
-- customer_subscriptions, followup_approval_queue, tenant_telemetry_daily,
-- whatsapp_call_permissions, whatsapp_calls, prompt_refinement_queue,
-- support_tickets, whatsapp_auth_state (⚠️ credenciales de sesión de
-- WhatsApp), whatsapp_sessions (⚠️ credenciales encriptadas de canales),
-- tenant_usage_metrics, messages (⚠️ contenido real de conversaciones),
-- app_users, prompt_versiones, saas_instances.
--
-- Por qué esto NO rompe nada del backend real: confirmado (CLAUDE.md
-- sección 62) que tanto `supabase` como `supabaseAdmin`
-- (server/services/supabaseClient.js) ya autentican con la
-- SERVICE_ROLE_KEY real en producción -- el backend YA opera como el rol
-- `service_role` siempre, nunca como `anon` de verdad. Restringir estas
-- políticas a `TO service_role` no le quita acceso a nada que el backend
-- use hoy -- solo le cierra la puerta a cualquiera que use la `anon key`
-- pública directo contra la API de Supabase, sin pasar por este backend.
--
-- `ALTER POLICY ... TO service_role` (no DROP+CREATE) preserva el
-- `USING (true)` real -- solo cambia a qué roles aplica. Cada bloque
-- chequea que la política exista antes de tocarla (por si alguna
-- tabla/migración específica nunca se corrió en esta base) -- seguro de
-- ejecutar aunque falte alguna. Mismo estilo explícito y repetitivo que
-- ya usa el resto del proyecto (ver RLS_Security_Fix.sql) -- sin
-- loops/arrays de PL/pgSQL, cada línea se puede leer y verificar sola.
-- ============================================================

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='leads' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.leads TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='services' AND policyname='Service Role full access on services') THEN ALTER POLICY "Service Role full access on services" ON public.services TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='providers' AND policyname='Service Role full access on providers') THEN ALTER POLICY "Service Role full access on providers" ON public.providers TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='appointments' AND policyname='Service Role full access on appointments') THEN ALTER POLICY "Service Role full access on appointments" ON public.appointments TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='business_settings' AND policyname='Service Role full access on business_settings') THEN ALTER POLICY "Service Role full access on business_settings" ON public.business_settings TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='appointment_booking_states' AND policyname='Service Role full access on appointment_booking_states') THEN ALTER POLICY "Service Role full access on appointment_booking_states" ON public.appointment_booking_states TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='appointment_reminders' AND policyname='Service Role full access on appointment_reminders') THEN ALTER POLICY "Service Role full access on appointment_reminders" ON public.appointment_reminders TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='customer_subscriptions' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.customer_subscriptions TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='followup_approval_queue' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.followup_approval_queue TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tenant_telemetry_daily' AND policyname='Service Role full access on telemetry') THEN ALTER POLICY "Service Role full access on telemetry" ON public.tenant_telemetry_daily TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_call_permissions' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.whatsapp_call_permissions TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_calls' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.whatsapp_calls TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='prompt_refinement_queue' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.prompt_refinement_queue TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='support_tickets' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.support_tickets TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_auth_state' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.whatsapp_auth_state TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='whatsapp_sessions' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.whatsapp_sessions TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tenant_usage_metrics' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.tenant_usage_metrics TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='messages' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.messages TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='app_users' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.app_users TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='prompt_versiones' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.prompt_versiones TO service_role; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='saas_instances' AND policyname='Service Role full access') THEN ALTER POLICY "Service Role full access" ON public.saas_instances TO service_role; END IF; END $$;

-- Segundo hallazgo, mismo patrón pero distinto (no es "sin TO", es un
-- WITH CHECK literalmente `true`): "System can insert logs" en
-- analysis_logs permite insertar CUALQUIER fila (con cualquier user_id)
-- sin ninguna verificación -- el propio comentario original de
-- Freemium_Migration.sql ya admitía la duda ("ensure auth.uid() = user_id"
-- sin aplicarlo de verdad). Se corrige para exigir auth.uid() real O
-- service_role, mismo criterio ya usado correctamente en
-- 15_PREDICTIVE_CONVERSION_ANALYSIS.sql para conversation_analyses/lead_alerts.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='analysis_logs' AND policyname='System can insert logs') THEN ALTER POLICY "System can insert logs" ON public.analysis_logs WITH CHECK (auth.uid() = user_id OR auth.role() = 'service_role'); END IF; END $$;

-- ✅ DONE. Verificar el resultado real con:
--   SELECT tablename, policyname, roles
--   FROM pg_policies
--   WHERE schemaname = 'public' AND policyname LIKE 'Service Role full access%'
--   ORDER BY tablename;
-- La columna `roles` debe mostrar `{service_role}` en cada fila que exista
-- en tu base, no `{public}`. Las filas de tablas que no tengas creadas
-- (ej. si no corriste todas las migraciones de voz/calling) simplemente
-- no van a aparecer -- no es un error.
