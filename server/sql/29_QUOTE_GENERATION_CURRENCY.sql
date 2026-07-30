-- ============================================================
-- ALEX IO V5: Moneda por tenant para cotizaciones automáticas
-- ============================================================
-- Reusa la tabla `services` que ya existe (13_APPOINTMENT_SCHEDULING.sql,
-- columna `price` ya presente) -- no hace falta un catálogo de productos
-- nuevo. Solo falta un lugar donde el tenant fije en qué moneda se
-- expresan esos precios para el PDF de cotización (pdfService.generateQuotePDF
-- ya soporta `currency`, default 'USD').

ALTER TABLE public.business_settings
    ADD COLUMN IF NOT EXISTS default_currency TEXT DEFAULT 'USD';
