-- 11_PERFORMANCE_INDEXES_V2.sql
-- FASE 3: Optimización de Rendimiento y corrección de columnas faltantes

-- 1. Primero nos aseguramos de que la columna tenant_id exista en tablas donde podría faltar
-- (Especialmente en rag_sources, que fue identificada en la auditoría)
ALTER TABLE public.rag_sources ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE public.customer_memories ADD COLUMN IF NOT EXISTS tenant_id uuid;

-- 2. Ahora sí creamos los índices para acelerar búsquedas
-- Índice para acelerar búsquedas de bots por tenant
CREATE INDEX IF NOT EXISTS idx_bots_tenant_id ON public.bots(tenant_id);

-- Índice para acelerar búsquedas de sesiones por tenant
CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_tenant_id ON public.whatsapp_sessions(tenant_id);

-- Índice para acelerar búsquedas de memorias por cliente y tenant
CREATE INDEX IF NOT EXISTS idx_customer_memories_tenant_customer ON public.customer_memories(tenant_id, customer_id);

-- Índice para búsquedas en rag_sources
CREATE INDEX IF NOT EXISTS idx_rag_sources_tenant_id ON public.rag_sources(tenant_id);

-- Índice para métricas y logs en mensajes
CREATE INDEX IF NOT EXISTS idx_messages_tenant_id ON public.messages(tenant_id);
CREATE INDEX IF NOT EXISTS idx_messages_instance_id ON public.messages(instance_id);
