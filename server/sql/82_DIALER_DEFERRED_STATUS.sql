-- 82_DIALER_DEFERRED_STATUS.sql
-- 17 noviembre 2026 (CP1, ampliado)
--
-- dialer_call_log.status no admitía 'deferred' -- necesario para que el
-- dialer (igual que campaign_jobs) pueda marcar "no se pudo verificar
-- opt-out, se reintenta" en vez de un éxito falso o un 'failed' terminal
-- que no se reintenta. Ver dialerQueueService.js.
--
-- 17 nov 2026, corregido: DROP CONSTRAINT IF EXISTS <nombre fijo> asume
-- que el constraint real se llama como lo generó Postgres por default
-- (dialer_call_log_status_check). La tabla fue creada por
-- sql/52_DIALER_SCHEMA.sql con un CHECK inline sin nombre explícito, así
-- que Postgres SÍ le puso ese nombre por default -- pero si la base de
-- producción no se creó corriendo esta cadena de migraciones en orden
-- (ej. se restauró de otro lado, o alguien renombró el constraint a
-- mano), el nombre real puede ser otro y el DROP de un nombre fijo sería
-- un no-op silencioso: quedarían DOS CHECK en la columna (el viejo,
-- restrictivo, y este) y el viejo seguiría rechazando 'deferred' igual.
-- Por eso esto busca el constraint real por columna (conkey), no por
-- nombre, y lo dropea sea como se llame.
DO $$
DECLARE
    cname text;
BEGIN
    FOR cname IN
        SELECT con.conname
        FROM pg_constraint con
        WHERE con.conrelid = 'dialer_call_log'::regclass
          AND con.contype = 'c'
          AND con.conkey = ARRAY[(
              SELECT attnum FROM pg_attribute
              WHERE attrelid = 'dialer_call_log'::regclass AND attname = 'status'
          )]::smallint[]
    LOOP
        EXECUTE format('ALTER TABLE dialer_call_log DROP CONSTRAINT %I', cname);
    END LOOP;
END $$;

ALTER TABLE dialer_call_log
  ADD CONSTRAINT dialer_call_log_status_check
  CHECK (status IN ('pending', 'initiated', 'answered', 'completed', 'failed', 'no_answer', 'skipped', 'deferred'));

-- Verificación sugerida después de correr esto:
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'dialer_call_log'::regclass AND contype = 'c';
-- -> debe devolver UNA sola fila, con 'deferred' en la lista.
