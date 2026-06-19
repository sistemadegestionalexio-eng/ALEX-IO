-- ============================================================
-- ACTUALIZACIÓN DE TRIGGER PARA MARCA BLANCA (WHITE LABEL)
-- Ejecutar en: Supabase Dashboard → SQL Editor
-- ============================================================

-- Modificamos la función existente para leer el agency_id al momento del registro
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    v_partner_id UUID;
    v_ref_code VARCHAR(30);
    v_agency_id UUID;
BEGIN
    -- Capturar el agency_id si fue pasado durante el registro (White Label)
    BEGIN
        v_agency_id := CAST(NEW.raw_user_meta_data->>'agency_id' AS UUID);
    EXCEPTION WHEN OTHERS THEN
        v_agency_id := NULL;
    END;

    INSERT INTO public.users (
        id, 
        email, 
        full_name, 
        company_name, 
        plan, 
        subscription_status, 
        monthly_message_limit, 
        monthly_messages_used, 
        created_at,
        managed_by_partner_id
    )
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
        COALESCE(NEW.raw_user_meta_data->>'company_name', ''),
        COALESCE(NEW.raw_user_meta_data->>'plan', 'free'),
        'active',
        1000,
        0,
        NOW(),
        v_agency_id
    )
    ON CONFLICT (id) DO NOTHING;

    -- Lógica de captura de referidos (Afiliados)
    v_ref_code := NEW.raw_user_meta_data->>'referral_code';
    IF v_ref_code IS NOT NULL THEN
        -- Buscar si el partner existe y está activo
        SELECT id INTO v_partner_id FROM public.partners WHERE referral_code = v_ref_code AND status = 'active';
        
        IF v_partner_id IS NOT NULL THEN
            -- Insertar la relación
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
