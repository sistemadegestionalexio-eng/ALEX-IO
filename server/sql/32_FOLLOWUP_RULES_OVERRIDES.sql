-- Migración 32: permite a cada tenant personalizar los tiempos del Agente
-- de Seguimiento (antes hardcodeados globalmente en RULES,
-- followUpAgentService.js -- ver CLAUDE.md sección 90/91, pedido
-- explícito del dueño de poder parametrizar el tiempo por negocio).
--
-- JSONB con overrides PARCIALES: solo las claves presentes en el objeto
-- pisan el default global; cualquier clave ausente sigue usando el valor
-- de RULES en el código. Claves válidas (ver OVERRIDABLE_RULE_KEYS en
-- followUpAgentService.js): COLD_LEAD_DAYS, HOT_STALLED_DAYS,
-- WARM_NURTURE_DAYS, FOLLOWUP_COOLDOWN_DAYS, MAX_FOLLOWUP_COUNT,
-- APPOINTMENT_UNCONFIRMED_HOURS_BEFORE, STALE_HUMAN_ESCALATION_HOURS,
-- DAILY_SUMMARY_MIN_GAP_HOURS, REACTIVATION_INACTIVE_DAYS,
-- BIRTHDAY_COOLDOWN_DAYS, CROSS_SELL_DELAY_HOURS,
-- REVIEW_REQUEST_DELAY_HOURS, RENEWAL_REMINDER_DAYS_BEFORE,
-- RENEWAL_REMINDER_COOLDOWN_DAYS, CHURN_ALERT_COOLDOWN_DAYS,
-- POST_CONSULT_CHECKIN_DELAY_HOURS, APPROVAL_QUEUE_EXPIRY_HOURS.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS followup_rules_overrides JSONB DEFAULT '{}'::jsonb;
