-- 88_YCLOUD_WALLET_PREPAGO.sql
-- 12 dic 2026 (decisión 2 del dueño, docs/PENDIENTES-ALEXIO.md punto 0):
-- el modo `plataforma` de YCloud (Enterprise/a medida/marca blanca) deja
-- de ser una cuota mensual fija -- pasa a ser saldo prepago: el comercio
-- deposita, y el consumo de WhatsApp se descuenta mensaje por mensaje
-- (entrante Y saliente, ver el hallazgo en el mismo punto del doc: el
-- contador viejo de `increment_messages_used` solo contaba entrantes).
--
-- OPT-IN explícito por tenant (`ycloud_wallet_enabled`, default FALSE):
-- esto es intencional y crítico -- los tenants `plataforma` que YA existen
-- hoy (Enterprise/marca blanca en producción, con bots reales
-- funcionando) tienen balance 0 por default. Si el debitado se aplicara
-- automáticamente a todos, se les cortaría el WhatsApp a comercios reales
-- en el mismo momento del deploy. El dueño tiene que habilitar la wallet
-- Y cargar un saldo inicial, tenant por tenant, antes de que el cobro por
-- mensaje empiece a regir para ese comercio puntual (ver
-- POST /api/superadmin/ycloud-wallet/:tenantId/enable).
--
-- 100% aditivo -- no borra ni modifica filas existentes. Columnas nuevas
-- con default seguro (FALSE/0), tabla nueva.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ycloud_wallet_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ycloud_wallet_balance_cents INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.ycloud_wallet_ledger (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES public.users(id),
    type TEXT NOT NULL CHECK (type IN ('deposit', 'debit', 'adjustment')),
    amount_cents INTEGER NOT NULL, -- positivo en deposit/adjustment, negativo en debit
    balance_after_cents INTEGER NOT NULL,
    direction TEXT, -- 'inbound' | 'outbound' -- solo tiene sentido en type='debit'
    note TEXT,
    created_by TEXT, -- email del superadmin que depositó, o NULL si fue un debit automático
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ycloud_wallet_ledger_tenant ON public.ycloud_wallet_ledger(tenant_id, created_at DESC);

-- Débito atómico -- se llama una vez por mensaje (entrante y saliente, ver
-- ycloudWalletService.js), así que tiene que resolver la condición de
-- carrera de "dos mensajes del mismo tenant llegan al mismo tiempo" con un
-- solo UPDATE, no con un select-then-update desde Node (eso SÍ puede
-- perder un descuento entre dos requests concurrentes).
CREATE OR REPLACE FUNCTION ycloud_wallet_debit(p_tenant_id UUID, p_amount_cents INTEGER, p_direction TEXT)
RETURNS TABLE(balance_cents INTEGER, allowed BOOLEAN)
LANGUAGE plpgsql
AS $$
DECLARE
    v_balance INTEGER;
BEGIN
    UPDATE public.users
    SET ycloud_wallet_balance_cents = ycloud_wallet_balance_cents - p_amount_cents,
        updated_at = NOW()
    WHERE id = p_tenant_id
      AND ycloud_wallet_balance_cents >= p_amount_cents
    RETURNING ycloud_wallet_balance_cents INTO v_balance;

    IF v_balance IS NULL THEN
        -- O no existe el tenant, o no le alcanza el saldo -- de cualquier
        -- forma, no se descuenta y no se manda/procesa el mensaje.
        SELECT ycloud_wallet_balance_cents INTO v_balance FROM public.users WHERE id = p_tenant_id;
        RETURN QUERY SELECT COALESCE(v_balance, 0), FALSE;
        RETURN;
    END IF;

    INSERT INTO public.ycloud_wallet_ledger (tenant_id, type, amount_cents, balance_after_cents, direction)
    VALUES (p_tenant_id, 'debit', -p_amount_cents, v_balance, p_direction);

    RETURN QUERY SELECT v_balance, TRUE;
END;
$$;

-- Depósito -- lo llama un SUPERADMIN a mano (ver
-- routes/superadmin/billingRoutes.js), no hay automático/tarjeta todavía
-- (decisión pendiente del dueño: "decidir si es manual al principio o
-- automático después" -- esto es la mitad manual).
CREATE OR REPLACE FUNCTION ycloud_wallet_deposit(p_tenant_id UUID, p_amount_cents INTEGER, p_note TEXT, p_created_by TEXT)
RETURNS TABLE(balance_cents INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
    v_balance INTEGER;
BEGIN
    UPDATE public.users
    SET ycloud_wallet_balance_cents = ycloud_wallet_balance_cents + p_amount_cents,
        updated_at = NOW()
    WHERE id = p_tenant_id
    RETURNING ycloud_wallet_balance_cents INTO v_balance;

    IF v_balance IS NULL THEN
        RAISE EXCEPTION 'tenant % no encontrado', p_tenant_id;
    END IF;

    INSERT INTO public.ycloud_wallet_ledger (tenant_id, type, amount_cents, balance_after_cents, note, created_by)
    VALUES (p_tenant_id, 'deposit', p_amount_cents, v_balance, p_note, p_created_by);

    RETURN QUERY SELECT v_balance;
END;
$$;
