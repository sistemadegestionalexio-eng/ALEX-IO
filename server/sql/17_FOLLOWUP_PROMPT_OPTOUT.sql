-- Migration 014: Parametrización del Agente de Seguimiento y Opt-Out por Lead

-- 1. Prompt personalizado para el Agente de Seguimiento por tenant
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS followup_agent_prompt TEXT;

-- 2. Toggle para silenciar/pausar seguimientos manuales por lead (ej. ya vendidos)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS followup_opt_out BOOLEAN DEFAULT false;
