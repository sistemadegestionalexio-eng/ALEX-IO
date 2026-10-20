-- ============================================================
-- ALEX IO V5: APPOINTMENT SCHEDULING AND REMINDERS SYSTEM
-- ============================================================

-- 1. Services Table
CREATE TABLE IF NOT EXISTS public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 30,
    color TEXT,
    price DECIMAL(10,2) DEFAULT 0.00,
    description TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Providers Table
CREATE TABLE IF NOT EXISTS public.providers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    timezone TEXT DEFAULT 'America/Mexico_City',
    working_hours JSONB DEFAULT '{"monday": ["09:00-18:00"], "tuesday": ["09:00-18:00"], "wednesday": ["09:00-18:00"], "thursday": ["09:00-18:00"], "friday": ["09:00-18:00"]}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Appointments Table
CREATE TABLE IF NOT EXISTS public.appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
    provider_id UUID REFERENCES public.providers(id) ON DELETE SET NULL,
    customer_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'no-show')),
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Appointment Reminders Table
CREATE TABLE IF NOT EXISTS public.appointment_reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
    scheduled_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Business Settings Table
CREATE TABLE IF NOT EXISTS public.business_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL UNIQUE,
    timezone TEXT DEFAULT 'America/Mexico_City',
    reminder_minutes_before INTEGER[] DEFAULT '{1440, 60}',
    cancellation_policy TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Appointment Booking States Table (Conversational chat states)
CREATE TABLE IF NOT EXISTS public.appointment_booking_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    remote_jid TEXT NOT NULL,
    current_step TEXT NOT NULL, -- 'SELECTING_SERVICE', 'SELECTING_PROVIDER', 'SELECTING_DATE', 'SELECTING_SLOT', 'CONFIRMING'
    service_id UUID,
    provider_id UUID,
    booking_date DATE,
    slots JSONB DEFAULT '[]'::jsonb,
    customer_name TEXT,
    customer_phone TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, instance_id, remote_jid)
);

-- Indices for performance
CREATE INDEX IF NOT EXISTS idx_services_tenant_id ON public.services(tenant_id);
CREATE INDEX IF NOT EXISTS idx_providers_tenant_id ON public.providers(tenant_id);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_id ON public.appointments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_appointments_start_time ON public.appointments(start_time);
CREATE INDEX IF NOT EXISTS idx_reminders_scheduled_at ON public.appointment_reminders(scheduled_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_booking_states_lookup ON public.appointment_booking_states(tenant_id, instance_id, remote_jid);

-- Enable Row Level Security (RLS)
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_booking_states ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist (to keep script idempotent)
DROP POLICY IF EXISTS "Tenant isolation on services" ON public.services;
DROP POLICY IF EXISTS "Tenant isolation on providers" ON public.providers;
DROP POLICY IF EXISTS "Tenant isolation on appointments" ON public.appointments;
DROP POLICY IF EXISTS "Tenant isolation on business_settings" ON public.business_settings;
DROP POLICY IF EXISTS "Tenant isolation on appointment_booking_states" ON public.appointment_booking_states;
DROP POLICY IF EXISTS "Tenant isolation on appointment_reminders" ON public.appointment_reminders;

-- Recreate policies for tenant isolation
CREATE POLICY "Tenant isolation on services" ON public.services FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on providers" ON public.providers FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on appointments" ON public.appointments FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on business_settings" ON public.business_settings FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on appointment_booking_states" ON public.appointment_booking_states FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on appointment_reminders" ON public.appointment_reminders FOR ALL
    USING (EXISTS (
        SELECT 1 FROM public.appointments a 
        WHERE a.id = appointment_id AND (a.tenant_id = auth.uid()::text OR a.tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId')
    ));

-- Grant service role full access
DROP POLICY IF EXISTS "Service Role full access on services" ON public.services;
DROP POLICY IF EXISTS "Service Role full access on providers" ON public.providers;
DROP POLICY IF EXISTS "Service Role full access on appointments" ON public.appointments;
DROP POLICY IF EXISTS "Service Role full access on business_settings" ON public.business_settings;
DROP POLICY IF EXISTS "Service Role full access on appointment_booking_states" ON public.appointment_booking_states;
DROP POLICY IF EXISTS "Service Role full access on appointment_reminders" ON public.appointment_reminders;

-- 21 oct 2026: `TO service_role` agregado a las 6 -- sin esto, Postgres
-- aplicaba la política a PUBLIC (cualquier rol via PostgREST, incluido
-- `anon`), y como las políticas permisivas se combinan con OR, esto
-- anulaba por completo la política real de "Tenant isolation on X" de
-- más abajo en este mismo archivo. Ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
CREATE POLICY "Service Role full access on services" ON public.services FOR ALL TO service_role USING (true);
CREATE POLICY "Service Role full access on providers" ON public.providers FOR ALL TO service_role USING (true);
CREATE POLICY "Service Role full access on appointments" ON public.appointments FOR ALL TO service_role USING (true);
CREATE POLICY "Service Role full access on business_settings" ON public.business_settings FOR ALL TO service_role USING (true);
CREATE POLICY "Service Role full access on appointment_booking_states" ON public.appointment_booking_states FOR ALL TO service_role USING (true);
CREATE POLICY "Service Role full access on appointment_reminders" ON public.appointment_reminders FOR ALL TO service_role USING (true);
