-- 77_COURSE_EXPIRY_REMINDERS.sql
-- 4 noviembre 2026
--
-- Pedido del dueño (3 nov 2026): para un tenant, cargar una base de
-- usuarios que hacen un curso que vence una vez por año -- agendar la
-- fecha de vencimiento, mandarles recordatorio por WhatsApp y mail, y
-- avisarle al administrador del tenant. Confirmado viable reutilizando el
-- motor de recordatorios ya probado (ver reminderService.js,
-- paymentReminderService.js) -- mismo patrón, tabla nueva paralela, no
-- una generalización de las existentes (mismo criterio ya aplicado 3
-- veces en este proyecto para loops/procesadores). 100% aditiva.

CREATE TABLE IF NOT EXISTS course_enrollees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    course_name TEXT NOT NULL,
    expires_at DATE NOT NULL,
    -- El bot/línea desde la que se manda el recordatorio -- mismo patrón
    -- nullable que payment_reminders.instance_id: si queda vacío, el
    -- procesador cae al bot Baileys más reciente del tenant.
    instance_id TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_course_enrollees_tenant ON course_enrollees(tenant_id, active);
CREATE INDEX IF NOT EXISTS idx_course_enrollees_expiry ON course_enrollees(expires_at) WHERE active = true;
ALTER TABLE course_enrollees ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS course_enrollee_reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollee_id UUID NOT NULL REFERENCES course_enrollees(id) ON DELETE CASCADE,
    scheduled_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    -- true en la fila del offset más próximo al vencimiento -- esa es la
    -- que además dispara el aviso al administrador del tenant (digest
    -- único por vencimiento, no un mail por cada offset configurado).
    notify_admin BOOLEAN NOT NULL DEFAULT false,
    retry_count INT NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_course_enrollee_reminders_due ON course_enrollee_reminders(scheduled_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_course_enrollee_reminders_enrollee ON course_enrollee_reminders(enrollee_id);
ALTER TABLE course_enrollee_reminders ENABLE ROW LEVEL SECURITY;

-- Offsets configurables por tenant -- semántica de "días antes del
-- vencimiento", mismo patrón que payment_reminder_days_before.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS course_reminder_days_before INT[] DEFAULT '{30,7,1}';
