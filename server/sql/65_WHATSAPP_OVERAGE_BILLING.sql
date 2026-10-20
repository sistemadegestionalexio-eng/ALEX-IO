-- 65_WHATSAPP_OVERAGE_BILLING.sql
-- 20 octubre 2026
--
-- Meta empezó a cobrar los mensajes de "Servicio" (respuestas libres
-- dentro de la ventana de 24hs -- el chat normal del bot) desde el 1 de
-- octubre de 2026, con un regalo de 1.000 mensajes gratis por mes por
-- número de WhatsApp (confirmado contra la documentación real de Meta
-- y la calculadora oficial en vivo, 20 oct 2026). Esto afecta SOLO a
-- tenants que usan WhatsApp OFICIAL (YCloud/360dialog/Meta Cloud/
-- Zernio-WhatsApp/Telnyx-WhatsApp) -- Baileys sigue 100% gratis, nunca
-- pasa por acá.
--
-- Decisión del dueño: no se puede absorber ese costo -- se cobra
-- aparte, como créditos prepagos (mismo patrón ya probado con
-- campaign_credits_balance): el tenant compra saldo de antemano; si se
-- queda sin saldo (y ya gastó los 1.000 gratis del mes), se bloquea el
-- envío puntual por WhatsApp oficial con un aviso claro -- nunca se le
-- cobra nada sin que haya pagado antes, y nunca se cae el bot entero
-- por esto.
--
-- 100% aditiva -- no borra ni modifica filas existentes.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS whatsapp_overage_balance_usd NUMERIC(10,4) NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS whatsapp_official_messages_used INTEGER NOT NULL DEFAULT 0;

-- RPC atómica -- mismo patrón que increment_messages_used() de
-- billing-setup.sql (UPDATE ... RETURNING, serializado por Postgres a
-- nivel de fila entre llamadas concurrentes del mismo tenant).
--
-- p_rate_usd = 0 significa "país todavía no verificado" (ver
-- utils/whatsappOverageRates.js) -- el mensaje se cuenta igual (para
-- que el contador ya venga corriendo correcto el día que carguemos la
-- tarifa real de ese país), pero nunca se descuenta saldo por un país
-- que no confirmamos.
CREATE OR REPLACE FUNCTION public.consume_whatsapp_official_message(
    p_tenant_id  UUID,
    p_free_limit INTEGER,
    p_rate_usd   NUMERIC
)
RETURNS TABLE(allowed BOOLEAN, used INTEGER, balance_after NUMERIC, charged NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_used    INTEGER;
    v_balance NUMERIC;
BEGIN
    UPDATE public.users
    SET whatsapp_official_messages_used = whatsapp_official_messages_used + 1
    WHERE id = p_tenant_id
    RETURNING whatsapp_official_messages_used, whatsapp_overage_balance_usd
    INTO v_used, v_balance;

    IF v_used IS NULL THEN
        -- Tenant no encontrado -- no hay nada que cobrar, se deja pasar.
        RETURN QUERY SELECT true, 0, 0::NUMERIC, 0::NUMERIC;
        RETURN;
    END IF;

    -- Dentro del regalo gratis de Meta -- no se toca el saldo.
    IF v_used <= p_free_limit OR p_rate_usd = 0 THEN
        RETURN QUERY SELECT true, v_used, v_balance, 0::NUMERIC;
        RETURN;
    END IF;

    -- Fuera del regalo gratis, con tarifa real conocida -- descuenta del
    -- saldo prepago si alcanza.
    IF v_balance >= p_rate_usd THEN
        UPDATE public.users
        SET whatsapp_overage_balance_usd = whatsapp_overage_balance_usd - p_rate_usd
        WHERE id = p_tenant_id
        RETURNING whatsapp_overage_balance_usd INTO v_balance;
        RETURN QUERY SELECT true, v_used, v_balance, p_rate_usd;
    ELSE
        -- Sin saldo suficiente -- revierte el contador (este mensaje
        -- puntual no se manda) y bloquea.
        UPDATE public.users
        SET whatsapp_official_messages_used = whatsapp_official_messages_used - 1
        WHERE id = p_tenant_id;
        RETURN QUERY SELECT false, v_used - 1, v_balance, 0::NUMERIC;
    END IF;
END;
$$;

-- Solo invocable por el backend (service_role) -- mismo criterio que el
-- resto de las RPC de este proyecto.
REVOKE EXECUTE ON FUNCTION public.consume_whatsapp_official_message(UUID, INTEGER, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_whatsapp_official_message(UUID, INTEGER, NUMERIC) TO service_role;
