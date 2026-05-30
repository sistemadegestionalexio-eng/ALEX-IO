-- ============================================================
-- SYNC AUTH.USERS → PUBLIC.USERS + TRIGGER PARA NUEVOS REGISTROS
-- Ejecutar en: Supabase Dashboard → SQL Editor
-- ============================================================

-- PASO 1: Insertar usuarios de auth.users que faltan en public.users
INSERT INTO public.users (
    id, 
    email, 
    full_name, 
    company_name,
    plan, 
    subscription_status,
    monthly_message_limit,
    monthly_messages_used,
    created_at
)
SELECT 
    au.id,
    au.email,
    COALESCE(au.raw_user_meta_data->>'full_name', au.email) AS full_name,
    COALESCE(au.raw_user_meta_data->>'company_name', '') AS company_name,
    COALESCE(au.raw_user_meta_data->>'plan', 'free') AS plan,
    'active' AS subscription_status,
    1000 AS monthly_message_limit,
    0 AS monthly_messages_used,
    au.created_at
FROM auth.users au
LEFT JOIN public.users pu ON au.id = pu.id
WHERE pu.id IS NULL
ON CONFLICT (id) DO NOTHING;

-- PASO 2: Actualizar role del superadmin
UPDATE public.users 
SET 
    plan = 'enterprise',
    subscription_status = 'active',
    monthly_message_limit = 999999
WHERE email = 'visasytrabajos@gmail.com';

-- PASO 3: Crear función + trigger para sync automático de nuevos usuarios
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    v_partner_id UUID;
    v_ref_code VARCHAR(30);
BEGIN
    INSERT INTO public.users (id, email, full_name, company_name, plan, subscription_status, monthly_message_limit, monthly_messages_used, created_at)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
        COALESCE(NEW.raw_user_meta_data->>'company_name', ''),
        COALESCE(NEW.raw_user_meta_data->>'plan', 'free'),
        'active',
        1000,
        0,
        NOW()
    )
    ON CONFLICT (id) DO NOTHING;

    -- Lógica de captura de referidos
    v_ref_code := NEW.raw_user_meta_data->>'referral_code';
    IF v_ref_code IS NOT NULL THEN
        -- Buscar si el partner existe y está activo
        SELECT id INTO v_partner_id FROM public.partners WHERE referral_code = v_ref_code AND status = 'active';
        
        IF v_partner_id IS NOT NULL THEN
            -- Insertar la relación (ignorar si por alguna razón falla para no frenar el registro)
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

-- Eliminar trigger viejo si existe
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

-- Crear trigger nuevo
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- PASO 4: Verificar resultado
SELECT id, email, plan, subscription_status, created_at 
FROM public.users 
ORDER BY created_at DESC
LIMIT 20;
