-- ============================================================
-- 17_FIX_NEW_USER_FREE_DEFAULTS.sql
-- Corrige el trigger on_auth_user_created (creado en SYNC_AUTH_TO_PUBLIC_USERS.sql)
-- que hoy le da a TODO usuario nuevo `monthly_message_limit = 1000` sin
-- importar el plan. Combinado con que /api/auth/register mandaba
-- `plan: 'PRO'` hardcodeado (ya corregido en server/index.js, 13 julio
-- 2026), esto significaba que cualquiera que se registrara recibía un
-- plan pago gratis con 1000 mensajes, sin pasar por el SuperAdmin ni por
-- ningún cobro real.
--
-- Decisión de negocio (13 julio 2026): plan real al registrarse es FREE,
-- con un tope de 200 mensajes ÚNICO (no se resetea todos los meses --
-- una vez consumidos, el bot deja de responder hasta que el cliente
-- pague un plan real). Ver también cron-billing.js, que ahora excluye a
-- los tenants FREE del reset mensual de monthly_messages_used.
--
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    v_partner_id UUID;
    v_ref_code VARCHAR(30);
    v_plan TEXT;
    v_limit INTEGER;
BEGIN
    v_plan := COALESCE(NEW.raw_user_meta_data->>'plan', 'FREE');
    v_limit := CASE WHEN v_plan = 'FREE' THEN 200 ELSE 1000 END;

    INSERT INTO public.users (id, email, full_name, company_name, plan, subscription_status, monthly_message_limit, monthly_messages_used, created_at)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
        COALESCE(NEW.raw_user_meta_data->>'company_name', ''),
        v_plan,
        'active',
        v_limit,
        0,
        NOW()
    )
    ON CONFLICT (id) DO NOTHING;

    -- Lógica de captura de referidos (sin cambios respecto al trigger anterior)
    v_ref_code := NEW.raw_user_meta_data->>'referral_code';
    IF v_ref_code IS NOT NULL THEN
        SELECT id INTO v_partner_id FROM public.partners WHERE referral_code = v_ref_code AND status = 'active';

        IF v_partner_id IS NOT NULL THEN
            BEGIN
                INSERT INTO public.referrals (partner_id, tenant_id, referred_user_id, referral_code)
                VALUES (v_partner_id, NEW.id, NEW.id, v_ref_code)
                ON CONFLICT DO NOTHING;
            EXCEPTION WHEN OTHERS THEN
                NULL; -- Silencioso
            END;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- El trigger en sí no cambia (misma función, mismo AFTER INSERT), solo se
-- reemplaza el cuerpo de la función que ya apunta.

-- ✅ DONE. Nadie que se registre de ahora en más va a recibir más de 200
-- mensajes de prueba sin plan real. Los usuarios YA registrados con
-- plan/límite viejos no se tocan acá -- si hay que corregir alguno
-- puntual, es un UPDATE manual del SuperAdmin.
