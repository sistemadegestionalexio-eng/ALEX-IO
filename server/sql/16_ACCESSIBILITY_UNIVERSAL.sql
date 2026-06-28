-- ============================================
-- ALEX IO — Módulo ALEX Inclusive (Accesibilidad Universal)
-- ============================================

-- Tabla de perfiles de accesibilidad por usuario
CREATE TABLE IF NOT EXISTS public.user_accessibility_profiles (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_identifier TEXT NOT NULL,  -- remoteJid de WhatsApp o senderId del webchat
    tenant_id       TEXT NOT NULL,
    
    -- Perfil detectado
    profile_type    TEXT DEFAULT 'standard',
    -- Valores: 'standard' | 'senior_dual' | 'low_vision' | 
    --          'low_hearing' | 'low_motor' | 'cognitive'
    
    -- Configuración activa
    font_size_multiplier  NUMERIC DEFAULT 1.0,  -- 1.0=normal, 1.5=grande, 2.0=muy grande
    high_contrast         BOOLEAN DEFAULT false,
    max_message_length    INTEGER DEFAULT 500,   -- límite de chars por respuesta
    quick_replies_only    BOOLEAN DEFAULT false, -- solo botones, sin texto libre
    avatar_sign_language  BOOLEAN DEFAULT false, -- activar Hand Talk SDK
    audio_first           BOOLEAN DEFAULT false, -- TTS activado
    simplified_language   BOOLEAN DEFAULT false, -- frases cortas, sin tecnicismos
    
    -- Señales detectadas (para el motor de detección)
    avg_message_length       NUMERIC DEFAULT 0,
    avg_response_time_sec    NUMERIC DEFAULT 0,
    typo_rate                NUMERIC DEFAULT 0,   -- 0.0 a 1.0
    short_message_rate       NUMERIC DEFAULT 0,   -- % mensajes < 15 chars
    messages_analyzed        INTEGER DEFAULT 0,
    
    -- Metadata
    detection_confidence  NUMERIC DEFAULT 0,  -- 0.0 a 1.0
    manually_set          BOOLEAN DEFAULT false,
    created_at            TIMESTAMPTZ DEFAULT NOW(),
    updated_at            TIMESTAMPTZ DEFAULT NOW(),
    
    UNIQUE(user_identifier, tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_accessibility_user 
    ON public.user_accessibility_profiles(user_identifier, tenant_id);
CREATE INDEX IF NOT EXISTS idx_accessibility_profile_type 
    ON public.user_accessibility_profiles(profile_type);

ALTER TABLE public.user_accessibility_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "accessibility_tenant_isolation"
ON public.user_accessibility_profiles FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');
