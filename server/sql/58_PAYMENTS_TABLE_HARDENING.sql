-- 58_PAYMENTS_TABLE_HARDENING.sql
-- 13 septiembre 2026
--
-- Auditoría externa #2 (Codex) confirmó que la tabla `payments` -- usada
-- hoy por creditOneOffPurchase() y por mercadopagoWebhook.js's
-- processPayment() para deduplicar pagos -- no tiene NINGUNA migración
-- rastreada en este repo. Se creó a mano en algún momento (drift real,
-- mismo tipo de hallazgo que el P1 de "migraciones manuales" del primer
-- audit). Esta migración la declara formalmente y le agrega un índice
-- único real por (provider, provider_payment_id) -- de acá en más, un
-- INSERT duplicado falla alto en vez de depender solo del chequeo
-- check-then-write en código (que ya existe, pero no es atómico).
--
-- Seguro de correr aunque la tabla YA exista: CREATE TABLE IF NOT EXISTS
-- no toca nada si ya está creada; los ADD COLUMN IF NOT EXISTS rellenan
-- cualquier columna que faltara sin tocar las que ya existen.
--
-- ADVERTENCIA REAL: si ya existen filas duplicadas por
-- (provider, provider_payment_id) en producción, el CREATE UNIQUE INDEX
-- de más abajo va a fallar con un error real de Postgres en vez de
-- aplicarse en silencio -- es la señal de que hay que limpiar esos
-- duplicados a mano antes de poder cerrar este hallazgo del todo. No
-- correr el resto de esta migración a ciegas si eso pasa.

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID,
    user_id UUID,
    provider TEXT NOT NULL,
    provider_payment_id TEXT NOT NULL,
    type TEXT,
    amount_usd NUMERIC,
    credits_added INT DEFAULT 0,
    plan_activated TEXT,
    status TEXT DEFAULT 'completed',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS tenant_id UUID;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_payment_id TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS type TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS amount_usd NUMERIC;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS credits_added INT DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS plan_activated TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'completed';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments(tenant_id);

-- El índice único real -- esto es lo que de verdad cierra la condición de
-- carrera, no solo el chequeo en código. Si falla acá por duplicados
-- reales ya existentes, DETENERSE y limpiarlos primero (ver advertencia
-- arriba).
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_payment_id_unique
    ON payments(provider, provider_payment_id);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
