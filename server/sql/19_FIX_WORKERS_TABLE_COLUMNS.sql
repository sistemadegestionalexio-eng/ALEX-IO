-- ============================================================
-- 19_FIX_WORKERS_TABLE_COLUMNS.sql
-- La tabla `workers` en producción quedó creada con un esquema viejo,
-- sin las columnas que el código actual espera (`current_bots`,
-- `region`, `updated_at`) -- confirmado contra la base real el 13 julio
-- 2026 al intentar registrar un worker nuevo (worker-02). El
-- `CREATE TABLE IF NOT EXISTS` de control_center_schema.sql no agrega
-- columnas a una tabla que ya existía con forma distinta -- por eso el
-- botón "Agregar Worker" del Control Center (POST /api/superadmin/workers,
-- que sí manda estas columnas) también fallaría hoy.
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS current_bots INTEGER DEFAULT 0;
ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS region TEXT DEFAULT 'us-east';
ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ✅ DONE.
