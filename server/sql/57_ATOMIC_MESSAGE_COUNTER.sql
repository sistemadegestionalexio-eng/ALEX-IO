-- 57_ATOMIC_MESSAGE_COUNTER.sql
-- 13 septiembre 2026
--
-- Auditoría externa (Codex) confirmó que server/index.js's POST
-- /api/widget/message ya intentaba llamar a esta función RPC (comentario
-- "SECURITY FIX ISSUE-019: Use atomic RPC") pero nunca existió en ninguna
-- migración del repo -- SIEMPRE caía al fallback no atómico (leer el
-- contador, comparar contra el límite, incrementar después de llamar a la
-- IA, fire-and-forget, sin await). Condición de carrera real: 2 mensajes
-- simultáneos podían pasar los dos el chequeo de límite antes de que
-- cualquiera incrementara.
--
-- Esta función hace el chequeo + incremento en una sola sentencia UPDATE
-- atómica a nivel de fila -- Postgres serializa las 2 llamadas
-- concurrentes, así que si el tenant tiene 1 mensaje de margen, una gana
-- y la otra devuelve allowed:false, nunca las dos allowed:true.
--
-- monthly_message_limit <= 0 se trata como "sin límite" (mismo criterio
-- que el chequeo viejo en server/index.js).
--
-- 100% aditiva -- no toca ninguna fila existente.

CREATE OR REPLACE FUNCTION increment_message_counter(t_id UUID)
RETURNS TABLE (allowed BOOLEAN, monthly_messages_used INT, monthly_message_limit INT) AS $$
BEGIN
    RETURN QUERY
    UPDATE users u
    SET monthly_messages_used = u.monthly_messages_used + 1
    WHERE u.id = t_id
      AND (u.monthly_message_limit <= 0 OR u.monthly_messages_used < u.monthly_message_limit)
    RETURNING TRUE, u.monthly_messages_used, u.monthly_message_limit;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT FALSE, u.monthly_messages_used, u.monthly_message_limit
        FROM users u WHERE u.id = t_id;
    END IF;
END;
$$ LANGUAGE plpgsql;
