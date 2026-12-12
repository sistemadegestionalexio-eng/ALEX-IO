/**
 * hotLeadAlertService.js
 * Servicio de alertas conversacionales en tiempo real para Leads Calientes.
 * Gestiona la detección y transición (evitando spammear alertas repetidas).
 */

const { supabase } = require('./supabaseClient');
const axios = require('axios');
const { notifyOwner } = require('./ownerNotifyService');

/**
 * Evalúa si un lead clasifica para disparar o resetear una alerta de Lead Caliente.
 * @param {string} tenantId 
 * @param {string} instanceId 
 * @param {string} remoteJid 
 * @param {number} newScore 
 */
async function handleHotLeadCheck(tenantId, instanceId, remoteJid, newScore) {
    if (!supabase) return;

    try {
        // 1. Obtener el estado actual del lead en Supabase
        const { data: lead, error: leadErr } = await supabase
            .from('leads')
            .select('id, score, hot_alerted, name')
            .eq('tenant_id', tenantId)
            .eq('remote_jid', remoteJid)
            .maybeSingle();

        if (leadErr) {
            console.error('❌ [HotLeadAlert] Error al consultar lead:', leadErr.message);
            return;
        }

        if (!lead) {
            console.warn(`⚠️ [HotLeadAlert] Lead no encontrado para remoteJid: ${remoteJid}`);
            return;
        }

        const previouslyAlerted = lead.hot_alerted || false;

        // Regla: Disparar alerta si score >= 60 y no fue alertado previamente
        if (newScore >= 60 && !previouslyAlerted) {
            console.log(`🔥 [HotLeadAlert] ¡Lead Caliente detectado! Tenant: ${tenantId}, JID: ${remoteJid}, Score: ${newScore}`);

            // Item 6 de docs/PENDIENTES-ALEXIO.md: antes se marcaba
            // hot_alerted=true ANTES de saber si había dónde avisar. Si el
            // comercio no tenía webhook ni owner_email, la alerta se perdía
            // en silencio y el lead quedaba marcado para siempre -- nunca
            // volvía a evaluarse aunque el dueño configurara el email
            // después. Ahora se busca la sesión PRIMERO, y solo se marca
            // hot_alerted si hay al menos un destinatario real; si no hay
            // ninguno, se deja sin marcar (el lead queda con su score real
            // y hot_alerted=false -- ese es el "registro" que permite
            // reintentar en la próxima evaluación).
            const { data: session } = await supabase
                .from('whatsapp_sessions')
                .select('webhook_url, company_name, owner_email')
                .eq('instance_id', instanceId)
                .maybeSingle();

            const hayDestinatario = !!(session && (session.webhook_url || session.owner_email));
            if (!hayDestinatario) {
                console.warn(`⚠️ [HotLeadAlert] Sin webhook ni owner_email configurados para instance ${instanceId} -- NO se marca hot_alerted, se reintenta cuando se configure un destinatario.`);
                return;
            }

            // A. Registrar el estado alertado en la base de datos (recién
            // acá, ya confirmado que hay a quién avisar)
            const { error: updateErr } = await supabase
                .from('leads')
                .update({ hot_alerted: true })
                .eq('id', lead.id);

            if (updateErr) {
                console.error('❌ [HotLeadAlert] Error al actualizar hot_alerted:', updateErr.message);
            }

            const phone = (remoteJid || '').split('@')[0];
            let webhookDelivered = false;

            if (session && session.webhook_url) {
                try {
                    await axios.post(session.webhook_url, {
                        event: 'hot_lead_alert',
                        timestamp: new Date().toISOString(),
                        tenant_id: tenantId,
                        instance_id: instanceId,
                        company_name: session.company_name,
                        remote_jid: remoteJid,
                        phone,
                        lead_name: lead.name || 'desconocido',
                        score: newScore
                    }, { timeout: 5000 });
                    console.log(`📡 [HotLeadAlert] Alerta enviada exitosamente a webhook: ${session.webhook_url}`);
                    webhookDelivered = true;
                } catch (webhookErr) {
                    console.warn(`⚠️ [HotLeadAlert] Error al despachar webhook a ${session.webhook_url}:`, webhookErr.message);
                }
            }

            // Fallback: si el webhook no está configurado o falló, avisar
            // por email al dueño del negocio (si tenemos su email).
            if (!webhookDelivered && session?.owner_email) {
                const companyName = session.company_name || 'tu negocio';
                const emailResult = await notifyOwner({
                    to: session.owner_email,
                    subject: `🔥 Lead caliente en ${companyName} (score ${newScore})`,
                    text: `${lead.name || 'Un cliente'} (${phone}) alcanzó un score de ${newScore}/100 en ${companyName}. Te recomendamos contactarlo pronto.`,
                    html: `<p><strong>${lead.name || 'Un cliente'}</strong> (${phone}) alcanzó un score de <strong>${newScore}/100</strong> en <strong>${companyName}</strong>.</p><p>Te recomendamos contactarlo pronto.</p>`,
                    tenantId
                });
                if (emailResult.success) {
                    console.log(`📧 [HotLeadAlert] Fallback por email enviado a ${session.owner_email}`);
                } else {
                    console.warn(`⚠️ [HotLeadAlert] Fallback por email también falló:`, emailResult.error);
                }
            } else if (!webhookDelivered) {
                console.warn(`⚠️ [HotLeadAlert] Sin webhook ni owner_email configurados para instance ${instanceId} — la alerta de lead caliente no se entregó a nadie.`);
            }
        }
        // Regla: Resetear alerta si el score cae por debajo de 40
        else if (newScore < 40 && previouslyAlerted) {
            console.log(`❄️ [HotLeadAlert] Reset de alerta de Lead Caliente (Score: ${newScore}). Tenant: ${tenantId}, JID: ${remoteJid}`);

            const { error: resetErr } = await supabase
                .from('leads')
                .update({ hot_alerted: false })
                .eq('id', lead.id);

            if (resetErr) {
                console.error('❌ [HotLeadAlert] Error al resetear hot_alerted:', resetErr.message);
            }
        }

    } catch (err) {
        console.error('❌ [HotLeadAlert] Excepción en control de alertas:', err.message);
    }
}

module.exports = { handleHotLeadCheck };
