/**
 * server/services/prospectingOutreachService.js
 *
 * 30 oct 2026 -- Fase 4 del plan de integración de Harvey
 * (github.com/ethanplusai/harvey, MIT): primer contacto (email) de la
 * PROSPECCIÓN PROPIA del dueño con negocios reales encontrados por
 * Sandalphon (Google Local Pack / OSM, Fase 1). Nunca se manda un email
 * solo -- siempre pasa por `outreachGate.js` (Fase 2) y por aprobación
 * humana vía link firmado por email, mismo patrón exacto que
 * followUp/followUpApproval.js (reusado, no reinventado): misma función
 * `createApprovalToken`/`verifyApprovalToken` (server/utils/
 * followupApprovalToken.js, ya soporta un `kind` arbitrario en el
 * payload firmado -- acá se usa `kind: 'prospecting'`, sin tocar ese
 * archivo), mismo `notifyOwner()` para avisar por email.
 *
 * Decisión de diseño explícita (CLAUDE.md, sesión del 30 oct 2026):
 * WhatsApp frío NO se usa para este primer contacto -- riesgo real de
 * baneo de la línea real del dueño. Email primero (bajo riesgo,
 * reversible); WhatsApp queda reservado para cuando el prospecto ya
 * respondió interesado (fuera del alcance de este archivo).
 */
const { supabase, supabaseAdmin } = require('./supabaseClient');
// alexBrain.js se requiere DENTRO de draftOutreachEmail(), no acá arriba a
// propósito: confirmado en vivo (30 oct 2026) que solo con requerirlo el
// proceso queda colgado (abre un handle que no se cierra solo, mismo
// patrón ya diagnosticado en la sección 12 de CLAUDE.md para
// whatsappSaas.js) -- requerirlo acá arriba arrastraría ese cuelgue a
// cualquier test que toque este archivo, aunque nunca llame a la función
// real. Requerirlo perezoso, dentro de la función, evita el problema sin
// tener que arreglar la causa de fondo en alexBrain.js (fuera de alcance
// de esta sesión).
const { checkOutreachMessage } = require('../utils/outreachGate');
const { createApprovalToken } = require('../utils/followupApprovalToken');
// ownerNotifyService.js también perezoso -- confirmado en vivo que
// arrastra adapterFactory.js (resolución de adaptadores de WhatsApp),
// mismo síntoma de cuelgue que alexBrain.js. Mismo motivo, mismo fix.
const { sendProspectingEmail } = require('./prospectingEmailService');

const db = () => supabaseAdmin || supabase;
const BACKEND_URL = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
const OWNER_EMAIL = process.env.PROSPECTING_OWNER_EMAIL || process.env.SUPERADMIN_EMAILS?.split(',')[0]?.trim();
const EMAIL_DOMAIN = process.env.EMAIL_DOMAIN || 'alexio.online';
const APPROVAL_PREFIX = '/api/prospecting-approval';
const TOKEN_KIND = 'prospecting';

const WRITER_PROMPT = `Eres un asistente comercial de ALEX IO (SaaS de automatización de ventas/soporte por WhatsApp con IA, www.alexio.online).
Vas a redactar un primer email FRÍO y de muy bajo compromiso a un negocio real para presentarle ALEX IO.

Reglas estrictas:
- Español, tono directo y breve -- nada de relleno corporativo.
- Máximo 120 palabras en el cuerpo.
- Mencioná el nombre del negocio una sola vez, al principio.
- Un solo pedido claro y de bajo compromiso al final (ej. "¿te sirve una demo de 10 minutos?"), nunca una venta dura.
- Nunca inventes datos del negocio que no te dieron -- si falta el rubro o la ciudad, no los menciones.
- Nunca prometas precios, descuentos ni resultados específicos.
- No uses firma ni despedida larga -- cerrá con "Alex" solo.

Respondé EXACTAMENTE en este formato, sin texto extra:
ASUNTO: <línea de asunto, máximo 60 caracteres>
CUERPO:
<el email>`;

/** Arma el prompt con los datos reales del negocio y parsea asunto/cuerpo de la respuesta del LLM. */
async function draftOutreachEmail({ business_name, category, city, website }) {
    const alexBrain = require('./alexBrain');
    const facts = [
        `Nombre del negocio: ${business_name}`,
        category ? `Rubro: ${category}` : null,
        city ? `Ciudad: ${city}` : null,
        website ? `Sitio web: ${website}` : null,
    ].filter(Boolean).join('\n');

    const result = await alexBrain.generateResponse({
        message: `Datos del negocio:\n${facts}\n\nRedactá el email ahora.`,
        history: [],
        botConfig: { bot_name: 'ProspectingWriter', customPrompt: WRITER_PROMPT },
    });

    const text = (result?.text || '').trim();
    const subjectMatch = text.match(/ASUNTO:\s*(.+)/i);
    const bodyMatch = text.match(/CUERPO:\s*([\s\S]+)/i);
    const subject = (subjectMatch?.[1] || `Automatizá WhatsApp en ${business_name}`).trim().slice(0, 100);
    const body = (bodyMatch?.[1] || text).trim();
    return { subject, body };
}

/**
 * Redacta, pasa por el gate (Fase 2) y encola para aprobación -- si el
 * gate rechaza el borrador, NO se encola ni se le manda nada al dueño
 * para revisar (un borrador roto no merece su tiempo; queda solo en el
 * log para diagnosticar el prompt de redacción si pasa seguido).
 */
async function enqueueOutreach({ source, business_name, email, phone, website, city, category }) {
    if (!email) return { queued: false, reason: 'missing_email' };

    const draft = await draftOutreachEmail({ business_name, category, city, website });
    const gate = checkOutreachMessage(draft.body, { allowedDomains: [EMAIL_DOMAIN], maxLength: 1500 });
    if (!gate.ok) {
        console.warn(`[ProspectingOutreach] Borrador para "${business_name}" rechazado por el gate, no se encola:`, JSON.stringify(gate.violations));
        return { queued: false, reason: 'gate_failed', violations: gate.violations };
    }

    const { data: inserted, error } = await db()
        .from('prospecting_outreach_queue')
        .insert({
            source, business_name, email, phone: phone || null, website: website || null,
            city: city || null, category: category || null,
            draft_subject: draft.subject, draft_message: draft.body,
        })
        .select('id')
        .single();

    if (error || !inserted) {
        // El índice único parcial (email activo) es el caso esperado más
        // común acá -- no es un error real, es "ya está en la cola o ya se
        // le mandó", silencioso a propósito (se loguea, no se revienta el
        // batch entero por un duplicado).
        console.warn(`[ProspectingOutreach] No se pudo encolar "${business_name}" <${email}>:`, error?.message);
        return { queued: false, reason: error?.message || 'insert_failed' };
    }

    if (!OWNER_EMAIL) {
        console.warn('[ProspectingOutreach] PROSPECTING_OWNER_EMAIL/SUPERADMIN_EMAILS no configurado -- el borrador quedó encolado pero nadie lo va a ver para aprobarlo.');
        return { queued: true, id: inserted.id, notified: false };
    }

    const approveUrl = `${BACKEND_URL}${APPROVAL_PREFIX}/${createApprovalToken(inserted.id, 'approve', TOKEN_KIND)}/approve`;
    const rejectUrl = `${BACKEND_URL}${APPROVAL_PREFIX}/${createApprovalToken(inserted.id, 'reject', TOKEN_KIND)}/reject`;

    const { notifyOwner } = require('./ownerNotifyService');
    const notifyResult = await notifyOwner({
        to: OWNER_EMAIL,
        subject: `📨 Prospección: aprobar email a "${business_name}"`,
        text: `Asunto: ${draft.subject}\n\n${draft.body}\n\n---\nPara: ${email}${phone ? ` · ${phone}` : ''}${city ? ` · ${city}` : ''}\nFuente: ${source}\n\nAprobar y enviar: ${approveUrl}\nDescartar: ${rejectUrl}\n\nSi no respondés en 72hs, no se envía nada.`,
        html: `<p><strong>Asunto:</strong> ${draft.subject}</p><blockquote>${draft.body.replace(/\n/g, '<br>')}</blockquote><p style="color:#888;font-size:0.9em">Para: ${email}${phone ? ` · ${phone}` : ''}${city ? ` · ${city}` : ''} · Fuente: ${source}</p><p><a href="${approveUrl}">✅ Aprobar y enviar</a> &nbsp;|&nbsp; <a href="${rejectUrl}">❌ Descartar</a></p><p style="color:#888;font-size:0.9em">Si no respondés en 72hs, no se envía nada.</p>`,
    }).catch((e) => ({ success: false, error: e.message }));

    if (!notifyResult?.success) {
        console.error(`[ProspectingOutreach] Falló email de aprobación para "${business_name}":`, notifyResult?.error);
    }

    return { queued: true, id: inserted.id, notified: !!notifyResult?.success };
}

/** Encola una tanda completa (ej. salida de Sandalphon con email ya resuelto). Nunca revienta el batch por un ítem individual. */
async function enqueueOutreachBatch(leads) {
    const results = [];
    for (const lead of leads) {
        try {
            results.push({ lead, result: await enqueueOutreach(lead) });
        } catch (e) {
            results.push({ lead, result: { queued: false, reason: e.message } });
        }
    }
    return results;
}

/** Mismo flujo que followUp/followUpApproval.js's resolveApprovalById, sin el chequeo de opt-out/tenant (no aplica acá). */
async function resolveOutreachById(queueId, action) {
    const { data: item, error } = await db()
        .from('prospecting_outreach_queue')
        .select('*')
        .eq('id', queueId)
        .maybeSingle();

    if (error || !item) return { ok: false, code: 'not_found' };
    if (item.status !== 'pending') return { ok: true, code: 'already_resolved', status: item.status };

    if (new Date(item.expires_at) < new Date()) {
        await db().from('prospecting_outreach_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'expired' };
    }

    if (action === 'reject') {
        await db().from('prospecting_outreach_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: true, code: 'rejected' };
    }

    // Defensa en profundidad: re-chequear el gate al momento de aprobar, no
    // solo al encolar (pudo pasar tiempo, o las reglas del gate pudieron
    // cambiar entre medio).
    const gate = checkOutreachMessage(item.draft_message, { allowedDomains: [EMAIL_DOMAIN], maxLength: 1500 });
    if (!gate.ok) {
        await db().from('prospecting_outreach_queue').update({ status: 'failed', resolved_at: new Date().toISOString(), error_message: `Gate rechazó el mensaje al aprobar: ${JSON.stringify(gate.violations)}` }).eq('id', item.id);
        return { ok: false, code: 'send_failed', reason: 'El mensaje no pasó la validación de seguridad al momento de aprobar.' };
    }

    const result = await sendProspectingEmail({
        to: item.email,
        subject: item.draft_subject,
        html: item.draft_message.replace(/\n/g, '<br>'),
        text: item.draft_message,
    });

    if (!result.success) {
        // Queda 'pending' a propósito (mismo criterio que followUpApproval.js)
        // -- se puede reintentar clickeando el link de nuevo más tarde.
        return { ok: false, code: 'send_failed', reason: result.error };
    }

    await db().from('prospecting_outreach_queue').update({ status: 'sent', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return { ok: true, code: 'sent' };
}

module.exports = {
    draftOutreachEmail,
    enqueueOutreach,
    enqueueOutreachBatch,
    resolveOutreachById,
};
