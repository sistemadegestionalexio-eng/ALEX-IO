-- 64_ATOMIC_COUPON_CONSUME.sql
-- 17 octubre 2026
--
-- Auditoría de seguridad confirmada: POST /api/billing/create-checkout
-- (server/routes/billing-portal.js) consumía el cupón (uses_count++ +
-- insert en discount_code_uses) apenas se CREABA el checkout, no cuando
-- el pago se confirmaba -- cualquier tenant podía agotar el cupón
-- público de un partner llamando la ruta N veces sin pagar nunca. Además
-- el chequeo `uses_count < max_uses` + el UPDATE posterior eran una
-- lectura-modificación-escritura NO atómica: con requests simultáneas,
-- un cupón de max_uses=1 se podía usar varias veces.
--
-- Esta función mueve el consumo real al momento en que el webhook de
-- pago confirma la transacción, y lo hace atómico -- mismo patrón ya
-- probado en increment_message_counter() (sección 57, 2026-09-13):
-- un UPDATE con WHERE a nivel de fila, que Postgres serializa entre
-- llamadas concurrentes.
--
-- Idempotencia real por referencia de pago (p_payment_ref, ej. el ID de
-- pago/orden del proveedor): se inserta primero el registro de uso con
-- INSERT ... ON CONFLICT (payment_ref) DO NOTHING -- si ya existía un
-- registro con esa misma referencia (reintento de webhook), el INSERT
-- no agrega filas y la función devuelve `true` sin volver a tocar
-- `uses_count`. Solo si el INSERT fue realmente nuevo se intenta el
-- UPDATE atómico sobre discount_codes; si ese UPDATE no afecta ninguna
-- fila (cupón agotado/inactivo/vencido justo en ese instante), se
-- revierte el registro de uso recién insertado (para no dejar un
-- discount_code_uses huérfano sin cupo real detrás) y se devuelve
-- `false` -- el caller NO debe frenar la activación del plan por esto,
-- el cliente ya pagó.
--
-- 100% aditiva -- no borra ni modifica filas existentes de
-- discount_codes/discount_code_uses.

-- 1. Columna nueva para la idempotencia por pago + índice único parcial
--    (parcial porque p_payment_ref puede venir NULL para usos sin una
--    referencia de pago real -- no queremos que dos NULLs choquen entre
--    sí en el índice único).
ALTER TABLE public.discount_code_uses ADD COLUMN IF NOT EXISTS payment_ref TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_discount_code_uses_payment_ref
    ON public.discount_code_uses (payment_ref)
    WHERE payment_ref IS NOT NULL;

-- 2. Función RPC atómica
CREATE OR REPLACE FUNCTION public.consume_discount_code(
    p_code_id       UUID,
    p_tenant_id     UUID,
    p_plan_key      TEXT,
    p_amount_saved  NUMERIC,
    p_payment_ref   TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_use_id     UUID;
    v_updated_id UUID;
BEGIN
    IF p_payment_ref IS NOT NULL THEN
        INSERT INTO discount_code_uses (code_id, tenant_id, plan_key, amount_saved, payment_ref)
        VALUES (p_code_id, p_tenant_id, p_plan_key, COALESCE(p_amount_saved, 0), p_payment_ref)
        ON CONFLICT (payment_ref) WHERE payment_ref IS NOT NULL DO NOTHING
        RETURNING id INTO v_use_id;

        IF v_use_id IS NULL THEN
            -- Ya existía un uso registrado con esta misma referencia de
            -- pago (reintento de webhook) -- el cupón ya fue contado
            -- para este pago, no se repite.
            RETURN TRUE;
        END IF;
    ELSE
        INSERT INTO discount_code_uses (code_id, tenant_id, plan_key, amount_saved, payment_ref)
        VALUES (p_code_id, p_tenant_id, p_plan_key, COALESCE(p_amount_saved, 0), NULL)
        RETURNING id INTO v_use_id;
    END IF;

    -- Recién ahora, con el uso ya registrado de forma única (o sin
    -- referencia de pago para distinguir), se reserva el cupo real --
    -- UPDATE atómico a nivel de fila, mismas condiciones que ya
    -- validaban /create-checkout y /validate-coupon.
    UPDATE discount_codes
    SET uses_count = uses_count + 1
    WHERE id = p_code_id
      AND active
      AND (max_uses IS NULL OR uses_count < max_uses)
      AND (valid_until IS NULL OR valid_until > now())
    RETURNING id INTO v_updated_id;

    IF v_updated_id IS NULL THEN
        -- Cupón agotado/inactivo/vencido justo en este instante -- se
        -- revierte el registro de uso recién insertado, no se deja un
        -- discount_code_uses huérfano sin cupo real.
        DELETE FROM discount_code_uses WHERE id = v_use_id;
        RETURN FALSE;
    END IF;

    RETURN TRUE;
END;
$$;

-- 3. Solo invocable por el backend (service_role) -- mismo criterio que
--    el resto de las RPC de este proyecto (ver 14_FIX_TELEMETRY_AND_RAG_RPC_ACCESS.sql).
REVOKE EXECUTE ON FUNCTION public.consume_discount_code(UUID, UUID, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_discount_code(UUID, UUID, TEXT, NUMERIC, TEXT) TO service_role;
