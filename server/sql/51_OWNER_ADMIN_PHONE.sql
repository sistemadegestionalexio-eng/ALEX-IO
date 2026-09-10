-- 51_OWNER_ADMIN_PHONE.sql
-- 10 septiembre 2026
--
-- Feature nueva: el dueño de cada tenant puede recibir las alertas del
-- sistema (lead caliente, resumen diario, bot desconectado, aprobación de
-- mensajes sensibles, sugerencia de prompt) por WhatsApp además de email,
-- y escribirle preguntas al mismo número para consultar datos reales de
-- su propio negocio (ver plan "Asistente de WhatsApp para el dueño de
-- cada tenant" en elegant-pondering-babbage.md).
--
-- Sin columna de "enabled" aparte -- si el número está vacío, el feature
-- está apagado para ese tenant; cargarlo lo prende. Sin addon pago (core
-- para todos los planes), mismo criterio ya usado para el aprendizaje
-- continuo de prompts.

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS owner_admin_phone TEXT;
