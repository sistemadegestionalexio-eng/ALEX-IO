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
ALTER TABLE dialer_call_log
  DROP CONSTRAINT IF EXISTS dialer_call_log_status_check;
ALTER TABLE dialer_call_log
  ADD CONSTRAINT dialer_call_log_status_check
  CHECK (status IN ('pending', 'initiated', 'answered', 'completed', 'failed', 'no_answer', 'skipped', 'deferred', 'unknown'));
