-- 80_AGENT_ACTION_LOG.sql
-- 13 noviembre 2026
--
-- ARM-Agente (Agent Relationship Management) -- primera mitad de "ARM"
-- del roadmap (ver memoria del ecosistema, sección 1 de la etapa 1:
-- "formalizar ARM como feature propia de ALEX IO", aclarado 12 nov que
-- son DOS features distintas bajo el mismo nombre, esta es la de
-- gobernanza/auditoría de agentes de IA, NO la de cuentas estratégicas
-- de ventas -- ver 81_ARM_ACCOUNT_MANAGEMENT.sql para esa otra).
--
-- Gobernanza/auditoría cuando un agente de IA propio de ALEX IO actúa en
-- nombre de un tenant hacia SU cliente final: hoy existen 3 agentes
-- reales con acciones consecuentes (Agente de Seguimiento -- envía
-- WhatsApp; Dialer saliente -- registra compromiso de pago/resultado de
-- venta/transferencia; Agente de Soporte entrante -- registra
-- resolución/transferencia), ninguno con un log visible para el tenant.
-- El agente de Moltbook se excluye a propósito -- es un solo agente de
-- toda la empresa, no actúa "en nombre de un tenant" (ver su propio
-- comentario en moltbookAgentService.js: "NO es una feature por-tenant").
--
-- Mismo criterio de acceso que tenant_api_keys (74_TENANT_API_KEYS.sql,
-- el patrón más reciente de este archivo de SQL): RLS habilitado SIN
-- políticas permisivas -- esta tabla nunca se consulta vía PostgREST
-- directo, solo desde el backend con supabaseAdmin (service_role),
-- filtrando por tenant_id en la propia query del endpoint autenticado
-- (GET /api/saas/agent-actions). Evita exponer de más mientras no haga
-- falta una policy JWT-based real.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS agent_action_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,     -- 'seguimiento' | 'dialer' | 'soporte'
    action_type TEXT NOT NULL,    -- ej. 'whatsapp_sent', 'payment_commitment', 'sale_outcome', 'transfer_to_human', 'resolution_logged'
    target TEXT,                  -- a quién/qué afectó (ej. teléfono, enmascarado donde aplica)
    summary TEXT,                 -- resumen corto legible para el tenant
    status TEXT NOT NULL DEFAULT 'success', -- 'success' | 'failed'
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_action_log_tenant_created ON agent_action_log(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_action_log_agent ON agent_action_log(agent_name);

ALTER TABLE agent_action_log ENABLE ROW LEVEL SECURITY;
