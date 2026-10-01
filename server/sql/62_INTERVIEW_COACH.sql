-- 62_INTERVIEW_COACH.sql
-- 1 octubre 2026
--
-- Currícula estructurada para el tenant "coach de entrevistas laborales"
-- -- mismo armazón exacto del tutor de idiomas (59_TUTOR_CURRICULUM.sql),
-- con `difficulty_tier` en vez de `cefr_level`: NO es RAG, por la misma
-- razón -- una ronda de entrevista de nivel "difícil" tiene que venir
-- después de "fácil"/"medio", gateado por nivel, nunca por similaridad
-- semántica.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS interview_rounds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track TEXT NOT NULL DEFAULT 'general', -- rubro/puesto de la ronda (ej. 'general', 'ventas', 'tech') -- mismo rol que `language` en lessons
    difficulty_tier TEXT NOT NULL, -- 'easy' | 'medium' | 'hard'
    order_index INT NOT NULL, -- orden absoluto dentro del track
    title TEXT NOT NULL,
    objectives TEXT,
    interviewer_prompt_fragment TEXT NOT NULL, -- se inyecta SOLO cuando el alumno está en esta ronda
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, track, order_index)
);

CREATE INDEX IF NOT EXISTS idx_interview_rounds_tenant_track ON interview_rounds(tenant_id, track, order_index);

ALTER TABLE interview_rounds ENABLE ROW LEVEL SECURITY;

-- Reusa la misma tabla `students`/login (60_STUDENT_ACCOUNTS.sql) -- un
-- alumno puede ser alumno de idiomas Y de entrevistas en el mismo tenant,
-- sin cuenta duplicada.
CREATE TABLE IF NOT EXISTS interview_progress (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL,
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track TEXT NOT NULL,
    current_round_id UUID REFERENCES interview_rounds(id),
    completed_round_ids UUID[] DEFAULT '{}',
    difficulty_tier_reached TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(student_id, tenant_id, track)
);

CREATE INDEX IF NOT EXISTS idx_interview_progress_student ON interview_progress(student_id, tenant_id);

ALTER TABLE interview_progress ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS interview_mistakes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL,
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    round_id UUID REFERENCES interview_rounds(id),
    mistake_type TEXT NOT NULL, -- 'content' | 'structure' | 'communication' | 'other'
    original_text TEXT NOT NULL,
    corrected_text TEXT NOT NULL,
    explanation TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interview_mistakes_student ON interview_mistakes(student_id, tenant_id, created_at DESC);

ALTER TABLE interview_mistakes ENABLE ROW LEVEL SECURITY;

-- "Un conector más" -- mismo criterio que language_tutor_purchased:
-- Enterprise lo tiene incluido, el resto lo prende el SuperAdmin a mano.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS interview_coach_purchased BOOLEAN DEFAULT false;
