-- 56_WHATSAPP_GROUP_CSV_EXPORTS.sql
-- 12 septiembre 2026
--
-- Export de participantes de un grupo de WhatsApp a un archivo CSV
-- descargable, pedido explícito del dueño: SEPARADO del CRM (no toca
-- `leads` para nada, ver importGroupContactsAsLeads en
-- whatsappGroupService.js -- esa función sigue intacta, sin cambios de
-- comportamiento), y procesado en tandas de 10 minutos (no todo de golpe)
-- para reducir el riesgo de que la actividad se vea automatizada.
--
-- Un job por exportación: `participants_pending` arranca con la lista
-- completa (una sola lectura real de groupMetadata(), Baileys no permite
-- leerla "de a partes") y se va vaciando de a 50 hacia `processed_rows`
-- cada vez que corre el procesador de 10 min
-- (checkGroupCsvExportJobs/processCsvExportBatch). El CSV final se arma
-- recién al descargar, a partir de `processed_rows` -- no se acumula
-- texto CSV a mano en cada tanda.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS whatsapp_group_csv_exports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    instance_id TEXT NOT NULL,
    group_jid TEXT NOT NULL,
    group_subject TEXT,
    status TEXT NOT NULL DEFAULT 'pending', -- pending | running | completed | failed
    participants_pending JSONB NOT NULL DEFAULT '[]',
    processed_rows JSONB NOT NULL DEFAULT '[]',
    total_participants INT NOT NULL DEFAULT 0,
    processed_count INT NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_group_csv_exports_status
    ON whatsapp_group_csv_exports(status);

CREATE INDEX IF NOT EXISTS idx_group_csv_exports_tenant
    ON whatsapp_group_csv_exports(tenant_id);

ALTER TABLE whatsapp_group_csv_exports ENABLE ROW LEVEL SECURITY;
