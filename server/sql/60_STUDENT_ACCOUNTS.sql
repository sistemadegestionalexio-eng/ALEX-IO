-- 60_STUDENT_ACCOUNTS.sql
-- 30 septiembre 2026
--
-- Cuentas de alumno para los tenants "solo web" (tutor de idiomas, y
-- después el coach de entrevistas) -- NO existía ningún concepto de
-- "cliente final con cuenta propia" en el proyecto, todo el login era de
-- negocios (tabla `users`). Mismo patrón de OTP+token firmado ya usado
-- en pending_signups (verificación por WhatsApp), pero por email.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    name TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, email)
);

ALTER TABLE students ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS pending_student_otp (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    name TEXT,
    otp_code_hash TEXT NOT NULL,
    otp_expires_at TIMESTAMPTZ NOT NULL,
    otp_attempts INT DEFAULT 0,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_student_otp_lookup ON pending_student_otp(tenant_id, email, created_at DESC);

ALTER TABLE pending_student_otp ENABLE ROW LEVEL SECURITY;
