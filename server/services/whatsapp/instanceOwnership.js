// Instance-ownership check against whatsapp_sessions, extracted from
// whatsappSaas.js (refactor: task #35, no behavior change).
//
// 18 julio 2026: estas rutas (RAG/knowledge, analytics) nunca validaban que
// instanceId perteneciera al tenant autenticado -- exactamente la
// vulnerabilidad de RAG ya documentada como corregida en routes/saas.js
// (verifyInstanceOwnership), pero como whatsappSaas.js se monta ANTES que
// saas.js en index.js, esta versión sin validar era la que realmente
// respondía, dejando el fix de saas.js como código muerto inalcanzable. Se
// replicó ahí el mismo check; este módulo es solo su extracción posterior.
const { supabase, isSupabaseEnabled } = require('../supabaseClient');

const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';

async function verifyInstanceOwnership(instanceId, tenantId) {
    if (!isSupabaseEnabled || !supabase || !instanceId || !tenantId) return false;
    const { data, error } = await supabase
        .from(sessionsTable)
        .select('instance_id')
        .eq('instance_id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    return !error && !!data;
}

module.exports = { verifyInstanceOwnership };
