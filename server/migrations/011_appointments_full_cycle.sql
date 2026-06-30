-- Agregar nuevos estados a la FSM existente
ALTER TABLE appointment_booking_states 
DROP CONSTRAINT IF EXISTS appointment_booking_states_current_step_check;

ALTER TABLE appointment_booking_states 
ADD CONSTRAINT appointment_booking_states_current_step_check 
CHECK (current_step IN (
    'SELECTING_SERVICE', 'SELECTING_PROVIDER', 'SELECTING_DATE', 
    'SELECTING_SLOT', 'CONFIRMING',
    'CANCEL_SELECTING_APPOINTMENT',   
    'CANCEL_CONFIRMING',              
    'RESCHEDULE_SELECTING_APPOINTMENT',
    'RESCHEDULE_SELECTING_DATE',      
    'RESCHEDULE_SELECTING_SLOT',      
    'RESCHEDULE_CONFIRMING'
));

-- Columna para guardar a qué cita se refiere (cancelar/reprogramar)
ALTER TABLE appointment_booking_states
    ADD COLUMN IF NOT EXISTS target_appointment_id UUID;

-- ── Protección 1: evitar doble booking (race condition) ──
ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show', 'rescheduled'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_no_double_booking
ON appointments (provider_id, appointment_date, appointment_time)
WHERE status = 'confirmed';

-- ── Protección 2: configuración de reglas de negocio por profesional ──
CREATE TABLE IF NOT EXISTS provider_booking_rules (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id             UUID NOT NULL,
    tenant_id               TEXT NOT NULL,
    min_hours_to_cancel     INTEGER DEFAULT 24,
    min_hours_to_reschedule INTEGER DEFAULT 24,
    max_reschedules_allowed INTEGER DEFAULT 2,
    auto_block_after_noshows INTEGER DEFAULT 3,
    created_at              TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(provider_id)
);

ALTER TABLE provider_booking_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "booking_rules_tenant_isolation"
ON provider_booking_rules FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');

-- ── Protección 3: tracking de no-shows por paciente ──
CREATE TABLE IF NOT EXISTS patient_attendance_history (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    patient_phone   TEXT NOT NULL,
    patient_name    TEXT,
    appointment_id  UUID,
    status          TEXT CHECK (status IN ('attended', 'no_show', 'cancelled_ok', 'cancelled_late')),
    created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_patient 
    ON patient_attendance_history(tenant_id, patient_phone);

ALTER TABLE patient_attendance_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "attendance_tenant_isolation"
ON patient_attendance_history FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');

-- ── Protección 4: log de notificaciones al profesional ──
CREATE TABLE IF NOT EXISTS provider_notifications (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    provider_id     UUID,
    appointment_id  UUID,
    type            TEXT CHECK (type IN ('new_booking', 'cancellation', 'reschedule', 'no_show')),
    message         TEXT,
    read            BOOLEAN DEFAULT false,
    created_at      TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE provider_notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "provider_notif_tenant_isolation"
ON provider_notifications FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');
