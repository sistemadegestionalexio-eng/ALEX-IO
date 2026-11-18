-- 83_DIALER_UNKNOWN_STATUS.sql
-- 17 noviembre 2026 (CP6)
--
-- Una fila de dialer_call_log puede quedar en 'initiated' para siempre si
-- el flujo se corta entre que Telnyx acepta la llamada y que
-- dialerConversationRelayService.js recibe un evento posterior (ver el
-- comentario ya existente en outboundDialerService.js sobre este mismo
-- síntoma). 'unknown' es el estado de reconciliación por tiempo -- no
-- significa que la llamada falló, significa que no se sabe. Ver
-- dialerReconciliationService.js.
--
-- Corre DESPUÉS de 82_DIALER_DEFERRED_STATUS.sql (ya deja el constraint
-- con el nombre fijo dialer_call_log_status_check), pero busca el
-- constraint real por columna igual que 82 -- mismo motivo: no asumir
-- que el nombre coincide si la base real no pasó por esa migración.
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
  CHECK (status IN ('pending', 'initiated', 'answered', 'completed', 'failed', 'no_answer', 'skipped', 'deferred', 'unknown'));

-- Verificación sugerida después de correr esto:
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'dialer_call_log'::regclass AND contype = 'c';
-- -> debe devolver UNA sola fila, con 'deferred' Y 'unknown' en la lista.
