-- ==============================================================================
-- 🧹 ALEX IO SaaS - CLEAN UP ORPHAN SESSIONS
-- Purpose: Remove temporary alex_* sessions created during the rendering loop
--          to prevent the backend from attempting background reconnections.
-- ==============================================================================

-- 1. Ver cuantas sesiones basura (alex_*) existen en la base de datos antes de borrar
SELECT instance_id, tenant_id, status, company_name, created_at
FROM whatsapp_sessions
WHERE instance_id LIKE 'alex_%'
ORDER BY created_at DESC;

-- 2. Eliminar las sesiones huérfanas específicas del tenant afectado
-- NOTA: Esto limpia únicamente las instancias creadas por el loop del día de hoy
-- para el tenant 'eaa787b2-21fe-4655-acec-3cd1b090c363'
DELETE FROM whatsapp_sessions
WHERE instance_id LIKE 'alex_%'
AND tenant_id = 'eaa787b2-21fe-4655-acec-3cd1b090c363';

-- 3. Confirmar que la limpieza fue exitosa
SELECT COUNT(*) as remaining_alex_sessions
FROM whatsapp_sessions
WHERE instance_id LIKE 'alex_%';
