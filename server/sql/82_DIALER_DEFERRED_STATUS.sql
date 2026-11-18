-- 82_DIALER_DEFERRED_STATUS.sql
-- 17 noviembre 2026 (CP1, ampliado)
--
-- dialer_call_log.status no admitía 'deferred' -- necesario para que el
-- dialer (igual que campaign_jobs) pueda marcar "no se pudo verificar
-- opt-out, se reintenta" en vez de un éxito falso o un 'failed' terminal
-- que no se reintenta. Ver dialerQueueService.js.
ALTER TABLE dialer_call_log
  DROP CONSTRAINT IF EXISTS dialer_call_log_status_check;
ALTER TABLE dialer_call_log
  ADD CONSTRAINT dialer_call_log_status_check
  CHECK (status IN ('pending', 'initiated', 'answered', 'completed', 'failed', 'no_answer', 'skipped', 'deferred'));
