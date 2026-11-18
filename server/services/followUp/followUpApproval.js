/**
 * server/services/followUp/followUpApproval.js
 *
 * Extraído de followUpAgentService.js (refactor de estructura, cero
 * cambio de comportamiento) -- la cola de aprobación humana para los
 * ítems sensibles (11+13+14 consolidados, Fase 3): el mensaje nunca se
 * manda solo, se encola y el dueño lo aprueba/rechaza por email (link
 * firmado) o desde el dashboard.
 *
 * `resolveApprovalById` es compartida entre el flujo público por email
 * (server/routes/followupApproval.js, sin sesión, seguridad vía token
 * HMAC) y el flujo autenticado del dashboard
 * (server/routes/saas/followupDashboard.js, con JWT) -- no duplicar la
 * lógica de expiración/opt-out/envío en dos lugares.
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');
const optOutService = require('../optOutService');
const { notifyOwner } = require('../ownerNotifyService');
const { createApprovalToken } = require('../../utils/followupApprovalToken');
const { sendFollowUp } = require('./followUpHelpers');

const db = () => supabaseAdmin || supabase;
const BACKEND_URL = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

async function enqueueApproval({ tenantId, itemType, leadId, appointmentId, instanceId, phone, draftMessage, templateName, lastMessageAt, ownerEmail, companyName, expiresHours }) {
    const insertPayload = {
        tenant_id: tenantId,
        item_type: itemType,
        lead_id: leadId || null,
        appointment_id: appointmentId || null,
        instance_id: instanceId,
        phone,
        draft_message: draftMessage || null,
        template_name: templateName || null,
        last_message_at: lastMessageAt || null
    };
    // Solo se fija explícito si viene un override -- sin esto, se deja
    // que corra el default de la tabla (48hs), igual que siempre.
    if (typeof expiresHours === 'number' && expiresHours > 0) {
        insertPayload.expires_at = new Date(Date.now() + expiresHours * 3600000).toISOString();
    }

    const { data: inserted, error } = await db()
        .from('followup_approval_queue')
        .insert(insertPayload)
        .select('id')
        .single();

    if (error || !inserted) {
        console.error('[FollowUpAgent] No se pudo encolar para aprobación:', error?.message);
        return { queued: false, reason: error?.message };
    }

    if (!ownerEmail) {
        console.warn(`[FollowUpAgent] Tenant ${tenantId} no tiene owner_email -- el mensaje quedó encolado pero nadie lo va a ver para aprobarlo.`);
        return { queued: true, notified: false };
    }

    const approveUrl = `${BACKEND_URL}/api/followup-approval/${createApprovalToken(inserted.id, 'approve')}/approve`;
    const rejectUrl = `${BACKEND_URL}/api/followup-approval/${createApprovalToken(inserted.id, 'reject')}/reject`;
    const preview = draftMessage || `[template: ${templateName}]`;

    await notifyOwner({
        to: ownerEmail,
        subject: `📝 Mensaje para aprobar -- ${companyName || 'tu negocio'}`,
        text: `El agente de seguimiento preparó este mensaje:\n"${preview}"\n\nAprobar y enviar: ${approveUrl}\nDescartar: ${rejectUrl}\n\nSi no respondés en 48hs, no se envía nada.`,
        html: `<p>El agente de seguimiento preparó este mensaje:</p><blockquote>${preview}</blockquote><p><a href="${approveUrl}">✅ Aprobar y enviar</a> &nbsp;|&nbsp; <a href="${rejectUrl}">❌ Descartar</a></p><p style="color:#888;font-size:0.9em">Si no respondés en 48hs, no se envía nada.</p>`,
        tenantId
    }).catch(e => console.error('[FollowUpAgent] Falló email de aprobación:', e.message));

    return { queued: true, notified: true };
}

/**
 * Resuelve un ítem de la cola de aprobación (approve/reject). Compartida
 * entre el flujo público por email (routes/followupApproval.js, sin
 * sesión, seguridad vía token HMAC) y el flujo autenticado del dashboard
 * (routes/followupDashboard.js, con JWT) para no duplicar la lógica de
 * expiración/opt-out/envío en dos lugares.
 *
 * `expectedTenantId` es opcional: el flujo del dashboard lo pasa para
 * confirmar que el ítem pertenece al tenant logueado antes de tocarlo; el
 * flujo por token no lo necesita porque el token YA prueba autorización
 * (está firmado con el queueId específico).
 */
async function resolveApprovalById(queueId, action, { expectedTenantId } = {}) {
    const { data: item, error } = await db()
        .from('followup_approval_queue')
        .select('*')
        .eq('id', queueId)
        .maybeSingle();

    if (error || !item) {
        return { ok: false, code: 'not_found' };
    }

    if (expectedTenantId && item.tenant_id !== expectedTenantId) {
        return { ok: false, code: 'not_found' }; // no revelar que existe en otro tenant
    }

    if (item.status !== 'pending') {
        return { ok: true, code: 'already_resolved', status: item.status };
    }

    if (new Date(item.expires_at) < new Date()) {
        await db().from('followup_approval_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'expired' };
    }

    if (action === 'reject') {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: true, code: 'rejected' };
    }

    // Aprobar: mandar de verdad, respetando opt-out (puede haber cambiado
    // entre que se encoló y que se aprueba) y la ventana de 24hs/template
    // real (puede haber pasado tiempo desde que se encoló) -- se reusa
    // sendFollowUp() en vez de reimplementar el envío.
    // 17 nov 2026 (CP1, ampliado): failClosed -- si no se puede verificar,
    // NO se marca 'rejected' (no lo está, no lo sabemos) ni se manda. El
    // ítem queda 'pending' sin tocar, así que aprobar de nuevo más tarde
    // (cuando la base vuelva) es simplemente reintentar la misma acción.
    let optedOut;
    try {
        optedOut = await optOutService.isOptedOut(item.tenant_id, 'whatsapp', item.phone, { failClosed: true });
    } catch (e) {
        return { ok: false, code: 'deferred', reason: 'No se pudo verificar opt-out (error de base). Reintentá en unos minutos.' };
    }
    if (optedOut) {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'opted_out' };
    }

    const result = await sendFollowUp({
        tenantId: item.tenant_id,
        instanceId: item.instance_id,
        phone: item.phone,
        message: item.draft_message,
        lastMessageAt: item.last_message_at,
        templateName: item.template_name,
        templateParams: item.template_params || undefined,
        templateLanguage: 'es'
    });

    if (!result.sent) {
        return { ok: false, code: 'send_failed', reason: result.reason };
    }

    await db().from('followup_approval_queue').update({ status: 'sent', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return { ok: true, code: 'sent' };
}

module.exports = { enqueueApproval, resolveApprovalById };
