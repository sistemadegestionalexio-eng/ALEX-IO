-- 53_PAYMENT_REMINDERS.sql
--
-- Extiende el motor de recordatorios (reminderService.js, solo citas hoy)
-- a recordatorios de pago/cobranza sobre `collections_accounts` (ya
-- existe, 52_DIALER_SCHEMA.sql). Tabla PARALELA a `appointment_reminders`,
-- no una alteración de esa -- appointment_reminders está hard-wired a
-- `appointments` vía FK + join embebido, no es reusable para una fuente
-- distinta sin reescribir esa consulta. Ver plan en
-- elegant-pondering-babbage.md. 100% aditiva.

-- El bot/línea desde la que se manda el recordatorio -- a diferencia de
-- `appointments`, `collections_accounts` no carga ningún canal propio.
-- Nullable: si queda vacío, el procesador cae al bot Baileys más
-- reciente del tenant (mismo criterio de fallback ya usado en
-- `GET /bots`).
ALTER TABLE collections_accounts
    ADD COLUMN IF NOT EXISTS instance_id TEXT;

CREATE TABLE IF NOT EXISTS payment_reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collections_account_id UUID NOT NULL REFERENCES collections_accounts(id) ON DELETE CASCADE,
    scheduled_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    retry_count INT NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_reminders_due ON payment_reminders(scheduled_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_payment_reminders_account ON payment_reminders(collections_account_id);
ALTER TABLE payment_reminders ENABLE ROW LEVEL SECURITY;

-- Offsets configurables por tenant -- semántica de "días", no "minutos"
-- como reminder_minutes_before (citas), y bidireccional: antes Y después
-- del vencimiento (dunning), no solo antes.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS payment_reminder_days_before INT[] DEFAULT '{3,1}',
    ADD COLUMN IF NOT EXISTS payment_reminder_overdue_days INT[] DEFAULT '{1,3,7}';
