/**
 * crmLabelsService.js — 2 dic 2026.
 *
 * Etiquetas del CRM configurables por tenant (columnas del Kanban +
 * nombres de canal) -- pedido explícito del dueño de no decidir esos
 * textos por él. Los defaults de acá son los mismos textos que ya
 * existían hardcodeados en client/src/components/crmPro/constants.js y
 * client/src/utils/channelIcons.jsx -- un tenant que nunca personaliza
 * nada ve exactamente lo mismo que veía antes.
 *
 * business_settings.crm_labels (sql/86_CRM_CUSTOM_LABELS.sql) guarda
 * overrides PARCIALES -- se mergean clave por clave contra los
 * defaults, nunca se reemplaza el objeto entero.
 */
const { supabase } = require('./supabaseClient');

// Mismos 5 ids que leads.stage (VALID_STAGES) -- el id nunca es
// editable, es lógica real; solo el texto que ve el dueño lo es.
const DEFAULT_COLUMN_LABELS = {
    new: 'Bandeja de entrada',
    qualified: 'Contactados',
    lost: 'Fríos',
    engaged: 'Calientes',
    converted: 'Agendó llamada',
};

// Mismas keys que CHANNEL_LABEL en channelIcons.jsx.
const DEFAULT_CHANNEL_LABELS = {
    whatsapp: 'WhatsApp',
    messenger: 'Messenger',
    instagram: 'Instagram',
    web: 'Web',
    webchat: 'Web',
    telegram: 'Telegram',
    tiktok: 'TikTok',
    line: 'LINE',
    discord: 'Discord',
    kakao: 'Kakao',
    qq: 'QQ',
    dialer: 'Llamada',
};

const MAX_LABEL_LENGTH = 40;

function mergeLabels(defaults, custom) {
    const out = { ...defaults };
    if (custom && typeof custom === 'object') {
        for (const key of Object.keys(defaults)) {
            const value = custom[key];
            if (typeof value === 'string' && value.trim()) {
                out[key] = value.trim().slice(0, MAX_LABEL_LENGTH);
            }
        }
    }
    return out;
}

function safeError(e, fallback = 'Error interno') {
    const isProd = process.env.NODE_ENV === 'production';
    return isProd ? fallback : (e?.message || fallback);
}

async function getCrmLabels(tenantId) {
    const { data, error } = await supabase
        .from('business_settings')
        .select('crm_labels')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    if (error) throw new Error(safeError(error));

    const custom = data?.crm_labels || {};
    return {
        columns: mergeLabels(DEFAULT_COLUMN_LABELS, custom.columns),
        channels: mergeLabels(DEFAULT_CHANNEL_LABELS, custom.channels),
    };
}

// Guarda solo lo que vino en el body -- nunca pisa con undefined/vacío
// lo que ya estaba guardado para otra clave (ver mergeLabels: valores
// no-string o vacíos se descartan, no se escriben como '').
async function setCrmLabels(tenantId, { columns, channels } = {}) {
    const { data: existing } = await supabase
        .from('business_settings')
        .select('crm_labels')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const existingCustom = existing?.crm_labels || {};
    const nextColumns = { ...(existingCustom.columns || {}) };
    const nextChannels = { ...(existingCustom.channels || {}) };

    if (columns && typeof columns === 'object') {
        for (const key of Object.keys(DEFAULT_COLUMN_LABELS)) {
            if (typeof columns[key] === 'string' && columns[key].trim()) {
                nextColumns[key] = columns[key].trim().slice(0, MAX_LABEL_LENGTH);
            }
        }
    }
    if (channels && typeof channels === 'object') {
        for (const key of Object.keys(DEFAULT_CHANNEL_LABELS)) {
            if (typeof channels[key] === 'string' && channels[key].trim()) {
                nextChannels[key] = channels[key].trim().slice(0, MAX_LABEL_LENGTH);
            }
        }
    }

    const crm_labels = { columns: nextColumns, channels: nextChannels };
    const { error } = await supabase
        .from('business_settings')
        .upsert({ tenant_id: tenantId, crm_labels, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' });
    if (error) throw new Error(safeError(error));

    return {
        columns: mergeLabels(DEFAULT_COLUMN_LABELS, nextColumns),
        channels: mergeLabels(DEFAULT_CHANNEL_LABELS, nextChannels),
    };
}

module.exports = {
    DEFAULT_COLUMN_LABELS,
    DEFAULT_CHANNEL_LABELS,
    mergeLabels,
    getCrmLabels,
    setCrmLabels,
};
