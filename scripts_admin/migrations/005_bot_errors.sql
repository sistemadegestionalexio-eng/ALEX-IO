-- Migration: 005_bot_errors.sql
-- Descripción: Tabla para logging de errores fatales de bots (isolation manager)
-- Fecha: 2026-06-05
-- IDEMPOTENTE: usar IF NOT EXISTS / IF EXISTS en todo

CREATE TABLE IF NOT EXISTS public.bot_error_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    TEXT,
  worker_id    TEXT,
  error_message TEXT,
  error_stack  TEXT,
  critical     BOOLEAN DEFAULT FALSE,
  resolved     BOOLEAN DEFAULT FALSE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bot_errors_tenant ON public.bot_error_logs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_bot_errors_critical ON public.bot_error_logs(critical, resolved);
