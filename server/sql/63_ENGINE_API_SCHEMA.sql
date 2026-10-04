-- 63_ENGINE_API_SCHEMA.sql
-- 4 octubre 2026
--
-- Etapa 1 de la "API motor" para Puentes Globales (ver plan en
-- elegant-pondering-babbage.md -- diseño completo, informe entregado al
-- dueño el 3-4 oct). Nuevo modelo: Puentes Globales maneja identidad/
-- login/pagos del alumno, Alex IO es el motor server-to-server -- SIN
-- cuentas de alumno, SIN JWT de alumno, SIN CORS (nunca lo llama un
-- navegador). `student_ref` es un seudónimo opaco que manda el caller,
-- nunca un email/nombre real.
--
-- 100% aditiva, no toca ninguna fila existente.

-- Claves de API por tenant -- nunca se guarda la clave en texto plano,
-- solo su hash HMAC (mismo criterio que otpHelper.js para los códigos de
-- un solo uso). Hasta 2 filas activas por tenant para poder rotar sin
-- downtime (se crea la nueva, se deja viva la vieja un tiempo, se
-- desactiva la vieja).
CREATE TABLE IF NOT EXISTS engine_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL, -- solo para mostrar en un panel ("eng_live_a1b2...") -- nunca alcanza para reconstruir la clave real
    label TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_engine_api_keys_tenant ON engine_api_keys(tenant_id, active);
ALTER TABLE engine_api_keys ENABLE ROW LEVEL SECURITY;

-- Una sesión = una práctica real (una entrevista, una clase). Vive en
-- Alex IO con vencimiento corto -- no hay cuenta de alumno que la
-- sostenga indefinidamente, a diferencia de pending_student_otp/students
-- (Fase anterior, sección 60/133 de CLAUDE.md).
CREATE TABLE IF NOT EXISTS engine_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product TEXT NOT NULL CHECK (product IN ('coach', 'tutor')),
    student_ref TEXT NOT NULL, -- seudónimo opaco, nunca email/nombre real
    org_ref TEXT, -- empresa de marca blanca del lado de Puentes Globales, o NULL
    context JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
    final_evaluation JSONB, -- rúbrica real generada en /end (1 sola llamada a IA), null hasta que la sesión termine
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_activity_at TIMESTAMPTZ DEFAULT NOW(),
    ended_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engine_sessions_tenant ON engine_sessions(tenant_id, student_ref);
CREATE INDEX IF NOT EXISTS idx_engine_sessions_expiry ON engine_sessions(expires_at) WHERE status = 'active';
ALTER TABLE engine_sessions ENABLE ROW LEVEL SECURITY;

-- Un turno por mensaje real. UNIQUE(session_id, idempotency_key) es la
-- idempotencia real -- un reintento con la misma clave nunca vuelve a
-- llamar a la IA, devuelve lo que ya se calculó.
CREATE TABLE IF NOT EXISTS engine_turns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES engine_sessions(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    evaluation JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(session_id, idempotency_key, role)
);
CREATE INDEX IF NOT EXISTS idx_engine_turns_session ON engine_turns(session_id, created_at);
ALTER TABLE engine_turns ENABLE ROW LEVEL SECURITY;

-- Progreso real del alumno -- mismo rol que student_progress/
-- interview_progress, pero por student_ref (TEXT, seudónimo) en vez de
-- student_id (UUID, FK a una tabla students que ya no existe en este
-- modelo). track_or_language guarda el `track` (coach) o `language`
-- (tutor, Etapa 2) según `product`.
CREATE TABLE IF NOT EXISTS engine_progress (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product TEXT NOT NULL CHECK (product IN ('coach', 'tutor')),
    student_ref TEXT NOT NULL,
    track_or_language TEXT NOT NULL,
    current_item_id UUID, -- apunta a interview_rounds.id o lessons.id según product -- sin FK (son 2 tablas distintas)
    completed_item_ids UUID[] DEFAULT '{}',
    level_reached TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, product, student_ref, track_or_language)
);
CREATE INDEX IF NOT EXISTS idx_engine_progress_student ON engine_progress(tenant_id, student_ref);
ALTER TABLE engine_progress ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS engine_mistakes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product TEXT NOT NULL CHECK (product IN ('coach', 'tutor')),
    student_ref TEXT NOT NULL,
    item_id UUID,
    mistake_type TEXT NOT NULL,
    original_text TEXT NOT NULL,
    corrected_text TEXT NOT NULL,
    explanation TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_engine_mistakes_student ON engine_mistakes(tenant_id, student_ref, created_at DESC);
ALTER TABLE engine_mistakes ENABLE ROW LEVEL SECURITY;

-- Para GET /usage agregando por organización de marca blanca (Etapa 3,
-- no construida todavía, pero la columna se agrega ya para no tener que
-- migrar ai_usage_logs dos veces).
ALTER TABLE ai_usage_logs
    ADD COLUMN IF NOT EXISTS org_ref TEXT;
