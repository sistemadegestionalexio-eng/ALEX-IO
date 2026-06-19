-- 11_PERFORMANCE_INDEXES.sql
-- FASE 3: Optimización de Rendimiento
-- Agregar índices para optimizar búsquedas por tenant_id, las cuales son muy frecuentes
-- debido al filtrado RLS y a los nuevos filtros obligatorios en la API.

-- Índice para acelerar búsquedas de bots por tenant
CREATE INDEX IF NOT EXISTS idx_bots_tenant_id ON public.bots(tenant_id);

-- Índice para acelerar búsquedas de sesiones por tenant
CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_tenant_id ON public.whatsapp_sessions(tenant_id);

-- Índice para acelerar búsquedas de memorias por cliente y tenant
CREATE INDEX IF NOT EXISTS idx_customer_memories_tenant_customer ON public.customer_memories(tenant_id, customer_id);

-- Índice para búsquedas en rag_sources
CREATE INDEX IF NOT EXISTS idx_rag_sources_tenant_id ON public.rag_sources(tenant_id);

-- Índice para métricas y logs
CREATE INDEX IF NOT EXISTS idx_messages_tenant_id ON public.messages(tenant_id);
CREATE INDEX IF NOT EXISTS idx_messages_instance_id ON public.messages(instance_id);
