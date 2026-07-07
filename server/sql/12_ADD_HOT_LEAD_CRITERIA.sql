-- Migración aditiva para criterios de lead caliente y control de alertas
ALTER TABLE public.bot_configs
  ADD COLUMN IF NOT EXISTS hot_lead_criteria JSONB DEFAULT NULL;

COMMENT ON COLUMN public.bot_configs.hot_lead_criteria IS
  'Criterios personalizados por tenant para calificar leads calientes. NULL = usar el diccionario genérico de scoringService.js. Formato: {"keywords": ["palabra1", "palabra2"], "questions": ["¿Qué pregunta indica interés real?"]}';

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS hot_alerted BOOLEAN DEFAULT FALSE;
