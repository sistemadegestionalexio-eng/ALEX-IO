-- 59_TUTOR_CURRICULUM.sql
-- 30 septiembre 2026
--
-- Currícula estructurada para el tenant "tutor de idiomas" (y reusable
-- después para el "coach de entrevistas", con difficulty_tier en vez de
-- cefr_level) -- NO es RAG. El RAG existente (document_chunks) busca por
-- similaridad semántica, sin garantía de orden; acá se necesita
-- exactamente lo contrario: lección N siempre antes que N+1, gateado por
-- nivel. Mismo criterio ya usado para `services`/`providers` (datos
-- estructurados, cargados a mano o revisados por el dueño, consultados
-- de forma determinística vía tools, nunca por embedding search).
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS lessons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL, -- 'de' | 'en' | 'fr' | 'pt'
    cefr_level TEXT NOT NULL, -- 'A1' | 'A2' | 'B1' | 'B2'
    order_index INT NOT NULL, -- orden absoluto dentro del idioma (A1 lección 1 = 1, A1 lección 2 = 2, A2 lección 1 = continúa la secuencia)
    title TEXT NOT NULL,
    objectives TEXT,
    teaching_prompt_fragment TEXT NOT NULL, -- se inyecta al prompt SOLO cuando el alumno está en esta lección
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, language, order_index)
);

CREATE INDEX IF NOT EXISTS idx_lessons_tenant_lang ON lessons(tenant_id, language, order_index);

ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS student_progress (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL,
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    current_lesson_id UUID REFERENCES lessons(id),
    completed_lesson_ids UUID[] DEFAULT '{}',
    cefr_level_reached TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(student_id, tenant_id, language)
);

CREATE INDEX IF NOT EXISTS idx_student_progress_student ON student_progress(student_id, tenant_id);

ALTER TABLE student_progress ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS student_mistakes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL,
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lesson_id UUID REFERENCES lessons(id),
    mistake_type TEXT NOT NULL, -- 'grammar' | 'vocab' | 'other'
    original_text TEXT NOT NULL,
    corrected_text TEXT NOT NULL,
    explanation TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_mistakes_student ON student_mistakes(student_id, tenant_id, created_at DESC);

ALTER TABLE student_mistakes ENABLE ROW LEVEL SECURITY;
