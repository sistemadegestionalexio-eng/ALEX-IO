-- 86_CRM_CUSTOM_LABELS.sql
-- 2 dic 2026 (pedido explícito del dueño: "no decidas los nombres por
-- mí, que sea configurable" -- las 5 columnas del Kanban del CRM y las
-- etiquetas de canal estaban hardcodeadas en el frontend, iguales para
-- todos los tenants).
--
-- Una sola columna JSONB, nullable. NULL = usa los defaults (los mismos
-- textos que ya existían en constants.js/channelIcons.jsx) -- un tenant
-- que nunca abre esta configuración no nota ningún cambio.
--
-- Forma: { "columns": { "new": "...", "qualified": "...", ... },
--          "channels": { "whatsapp": "...", "instagram": "...", ... } }
-- Son overrides PARCIALES -- el backend mergea con los defaults clave
-- por clave, así que guardar solo 2 de las 5 columnas no rompe las
-- otras 3.
--
-- 100% aditiva -- no borra ni modifica filas existentes.

ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS crm_labels JSONB;
