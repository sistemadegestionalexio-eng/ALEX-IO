-- ============================================
-- ALEX IO — Módulo Predictivo y de Análisis Conversacional
-- ============================================

-- Table to store structured AI analysis for conversations
CREATE TABLE IF NOT EXISTS public.conversation_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    remote_jid TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    analysis JSONB NOT NULL,
    lead_temperature TEXT CHECK (lead_temperature IN ('cold', 'warm', 'hot')),
    purchase_intent_score INTEGER,
    predicted_close_probability INTEGER,
    next_action TEXT,
    priority_follow_up BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, remote_jid)
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_conv_analyses_tenant_id ON public.conversation_analyses(tenant_id);
CREATE INDEX IF NOT EXISTS idx_conv_analyses_priority_follow_up ON public.conversation_analyses(priority_follow_up) WHERE priority_follow_up = true;
CREATE INDEX IF NOT EXISTS idx_conv_analyses_predicted ON public.conversation_analyses(predicted_close_probability);

-- RLS Security
ALTER TABLE public.conversation_analyses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON public.conversation_analyses 
FOR ALL USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');


-- Table to store real-time/high-priority lead alerts
CREATE TABLE IF NOT EXISTS public.lead_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    remote_jid TEXT,
    type TEXT NOT NULL,
    message TEXT,
    read BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_lead_alerts_tenant_id ON public.lead_alerts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_lead_alerts_unread ON public.lead_alerts(tenant_id) WHERE read = false;

-- RLS Security
ALTER TABLE public.lead_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON public.lead_alerts 
FOR ALL USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');
