-- ============================================================
-- 78_APPOINTMENT_OVERLAP_CONSTRAINT.sql
--
-- Cierra un race condition real de overbooking (encontrado 5 nov 2026,
-- durante el diseño de Jarvis): createAppointment() en
-- appointmentService.js hace un SELECT de conflicto y despues un INSERT
-- separado, sin transaccion ni lock -- dos reservas simultaneas para el
-- mismo profesional/horario pueden pasar el SELECT las dos y terminar
-- las dos insertadas. El SELECT de JS sigue ahi como atajo rapido para
-- el caso normal (no concurrente); este constraint es la red de
-- seguridad real a nivel de base de datos, la que no se puede saltear
-- sin importar cuantas conexiones concurrentes lo intenten.
--
-- Tambien agrega idempotency_key -- si un caller (Jarvis u otro agente
-- externo con API key de tenant) reintenta la misma solicitud por
-- timeout, la segunda llamada debe devolver el turno ya creado, no
-- duplicarlo.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS time_range tstzrange
    GENERATED ALWAYS AS (tstzrange(start_time, end_time, '[)')) STORED;

DO $$
BEGIN
    ALTER TABLE public.appointments
        ADD CONSTRAINT no_overlapping_appointments
        EXCLUDE USING gist (provider_id WITH =, time_range WITH &&)
        WHERE (status <> 'cancelled');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_idempotency
    ON public.appointments (tenant_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Verificacion sugerida despues de correr esto en el SQL Editor de Supabase:
--   SELECT conname FROM pg_constraint WHERE conname = 'no_overlapping_appointments';
--   -> debe devolver 1 fila.
