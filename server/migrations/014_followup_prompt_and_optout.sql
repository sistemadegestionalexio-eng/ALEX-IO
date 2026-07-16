-- 15 julio 2026: personalización del Agente de Seguimiento + opt-out
-- individual por lead (revisión del plan de Antigravity, implementado por
-- Claude corrigiendo 3 gaps encontrados en la revisión -- ver CLAUDE.md).

ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS followup_agent_prompt TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS followup_opt_out BOOLEAN DEFAULT false;
