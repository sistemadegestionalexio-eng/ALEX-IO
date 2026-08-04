-- ============================================================
-- ALEX IO V5: Auditoría de arranque de proceso (PROCESS_ROLE) y
-- restauración de sesiones de WhatsApp
-- ============================================================
-- 4 agosto 2026: el bot "Dueño WhatsApp" quedó horas desconectándose en
-- ráfagas porque `PROCESS_ROLE=backup` terminó puesto en el worker
-- PRINCIPAL (whatsapp-fullstack) por error, en vez de en el standby
-- (saas-alex-io-v5) -- diagnosticarlo requirió reconstruir a mano, con
-- varias consultas, el historial de transiciones de status de
-- `whatsapp_sessions` y curlear los 2 servicios de Render repetidas
-- veces para descubrirlo. `PROCESS_ROLE` es una variable de entorno de
-- Render -- no hay forma de auditar SUS cambios desde acá (Render no
-- expone ese historial), pero sí se puede dejar un rastro real de CADA
-- arranque del proceso: con qué `process_role` arrancó, en qué
-- hostname, y si `restoreSessions()` corrió y cuántas sesiones
-- encontró/restauró. Con esto, la próxima vez que un bot se quede sin
-- reconectar, la primera consulta (`SELECT * FROM server_boot_log ORDER
-- BY booted_at DESC LIMIT 10`) va a mostrar el problema en segundos en
-- vez de horas.
--
-- 100% aditivo -- no cambia ningún comportamiento existente, solo
-- agrega 1-2 inserts por arranque del proceso.

CREATE TABLE IF NOT EXISTS public.server_boot_log (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hostname          TEXT,
    worker_id         TEXT,
    process_role      TEXT NOT NULL,
    is_primary        BOOLEAN NOT NULL,
    app_version       TEXT,
    node_env          TEXT,
    booted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_server_boot_log_booted_at ON public.server_boot_log (booted_at DESC);

ALTER TABLE public.server_boot_log ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated -- solo el backend (service_role,
-- que bypassa RLS) y consultas manuales del dueño en el SQL Editor.

-- Registra cada corrida real de restoreSessions() -- si NO aparece
-- ninguna fila reciente para un `hostname` que sí tiene
-- `server_boot_log.is_primary = true`, es la señal de que ese proceso
-- arrancó como principal pero por algún motivo nunca restauró nada
-- (ej. Supabase caído en ese momento, error temprano, etc.) -- distinto
-- del caso de hoy (arrancó como backup a propósito/por error), pero
-- igual de útil de tener a la vista.
CREATE TABLE IF NOT EXISTS public.session_restore_log (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hostname          TEXT,
    process_role      TEXT,
    sessions_found    INTEGER,
    sessions_restored INTEGER,
    error             TEXT,
    occurred_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_restore_log_occurred_at ON public.session_restore_log (occurred_at DESC);

ALTER TABLE public.session_restore_log ENABLE ROW LEVEL SECURITY;

-- Consulta útil para diagnosticar un bot que no reconecta (correr en el
-- SQL Editor):
--   SELECT hostname, process_role, is_primary, booted_at
--   FROM server_boot_log ORDER BY booted_at DESC LIMIT 10;
--
--   SELECT hostname, process_role, sessions_found, sessions_restored, occurred_at
--   FROM session_restore_log ORDER BY occurred_at DESC LIMIT 10;

-- ✅ DONE.
