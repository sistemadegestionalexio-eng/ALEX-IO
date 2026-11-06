-- ============================================================
-- 79_APPOINTMENT_EXCEPTIONS_AND_BUFFER.sql
--
-- 6 nov 2026 (roadmap Enterprise de citas, gaps #3 y #4 del informe):
--
-- 1. providers.schedule_exceptions -- días puntuales en los que el
--    profesional NO trabaja (feriados, vacaciones, licencia), por
--    encima de su patrón semanal fijo en working_hours. Formato:
--    [{"date": "2026-12-25", "reason": "Feriado"}, ...]
--    Modelo simple: día completo libre, sin franjas horarias parciales
--    -- cubre el caso real (vacaciones/feriado) sin la complejidad de
--    medios días, que no se pidió.
--
-- 2. services.buffer_minutes -- minutos de limpieza/traslado que hay
--    que dejar libres DESPUÉS de cada turno de este servicio, antes de
--    que pueda empezar el siguiente con el mismo profesional.
--
-- 3. services.any_available_provider -- si true, el cliente no necesita
--    elegir profesional al agendar este servicio: el sistema ofrece/
--    asigna automáticamente el primero disponible en el horario
--    elegido (menos friccion para servicios donde da lo mismo quién
--    atienda).
-- ============================================================

ALTER TABLE public.providers
    ADD COLUMN IF NOT EXISTS schedule_exceptions JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS buffer_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS any_available_provider BOOLEAN NOT NULL DEFAULT false;

-- Verificación sugerida después de correr esto en el SQL Editor de Supabase:
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'providers' AND column_name = 'schedule_exceptions';
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'services' AND column_name IN ('buffer_minutes', 'any_available_provider');
--   -> deben devolver 1 y 2 filas respectivamente.
