/**
 * server/services/followUp/followUpSensitiveChecks.js
 *
 * Extraído de followUpAgentService.js (refactor de estructura, cero
 * cambio de comportamiento) -- chequeos "internos" (nunca le escriben
 * directo al lead) y los sensibles que requieren aprobación humana:
 *   19 -> checkStaleEscalation()    (conversación pausada sin respuesta humana)
 *   18 -> checkDailySummary()       (resumen interno al dueño)
 *    7 -> checkChurnIntent()        (intención de baja, solo alerta interna)
 *   11+13+14 -> checkPostConsultCheckIn() (check-in post-consulta, vía cola de aprobación)
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');
const optOutService = require('../optOutService');
const { notifyOwner } = require('../ownerNotifyService');
const { createNotification } = require('../notificationService');
const {
    rulesFor,
    loosestBound,
    getCompanyName,
    getTemplateConfig,
    draftFollowUpMessage,
    classifyChurnRisk
} = require('./followUpHelpers');
const { enqueueApproval } = require('./followUpApproval');

const db = () => supabaseAdmin || supabase;

// 18 nov 2026 (A18, tanda 2): mismo criterio que followUpSalesChecks.js
// -- estas escrituras corren DENTRO de for-loops sobre hasta 200 filas
// por corrida, nunca se tira (tumbaría el resto del lote por una sola
// fila con error). Duplicado acá en vez de importar desde
// followUpSalesChecks.js -- mismo motivo que el resto de los helpers
// chicos de este paquete: no acoplar este archivo a los exports
// internos de otro que no los expone hoy.
function logFollowUpWriteError(label, table, rowId, error) {
    console.error(`❌ [FollowUpAgent] ${label} (tabla=${table}, id=${rowId}):`, {
        message: error.message, code: error.code, details: error.details, hint: error.hint
    });
}

// --- Ítem 19: escalar conversaciones pausadas sin respuesta humana ---

async function checkStaleEscalation(tenantIds, sessionCache, rulesByTenant) {
    const looseStaleCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'STALE_HUMAN_ESCALATION_HOURS', 'min') * 3600000).toISOString();

    const { data: paused, error } = await db()
        .from('conversation_states')
        .select('id, tenant_id, instance_id, remote_jid, paused_at, escalated_at')
        .in('tenant_id', tenantIds)
        .eq('is_bot_paused', true)
        .is('escalated_at', null)
        .lt('paused_at', looseStaleCutoff)
        .limit(100);

    if (error) {
        console.error('[FollowUpAgent] Error consultando conversation_states:', error.message);
        return;
    }

    for (const conv of paused || []) {
        const tr = rulesFor(rulesByTenant, conv.tenant_id);
        if (new Date(conv.paused_at).getTime() >= Date.now() - tr.STALE_HUMAN_ESCALATION_HOURS * 3600000) continue;

        const { companyName, ownerEmail } = await getCompanyName(conv.instance_id, sessionCache);
        if (!ownerEmail) continue;

        const phone = (conv.remote_jid || '').split('@')[0];
        const hoursWaiting = Math.round((Date.now() - new Date(conv.paused_at).getTime()) / 3600000);

        await notifyOwner({
            to: ownerEmail,
            subject: `⏳ Cliente esperando respuesta hace ${hoursWaiting}h en ${companyName || 'tu negocio'}`,
            text: `Un cliente (${phone}) tiene la conversación pausada (esperando a una persona) hace ${hoursWaiting} horas sin respuesta.`,
            html: `<p>Un cliente (<strong>${phone}</strong>) tiene la conversación pausada (esperando a una persona) hace <strong>${hoursWaiting} horas</strong> sin respuesta.</p>`,
            tenantId: conv.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de escalado:', e.message));

        const { error: escalateErr } = await db().from('conversation_states').update({ escalated_at: new Date().toISOString() }).eq('id', conv.id);
        if (escalateErr) {
            // Si falla, el próximo poll puede volver a mandar el mismo
            // mail de escalado al dueño -- molesto (email interno
            // repetido), no un riesgo de dato/plata. Se loguea, no se
            // tira (no cortar el resto del lote).
            logFollowUpWriteError('No se pudo marcar escalated_at (puede repetirse el email de escalado)', 'conversation_states', conv.id, escalateErr);
        }
    }
}

// --- Ítem 18: resumen diario interno para el dueño ---

// 3 agosto 2026: pedido explícito del dueño -- "que no sea solo un bot
// sino un embudo completo de ventas": una sugerencia de NEGOCIO (no de
// texto de prompt) basada en la distribución real de temperatura de
// leads y en si los leads calientes efectivamente llegan a agendar un
// turno. Versión de reglas simples, sin IA -- con el volumen real de
// leads todavía bajo por tenant (confirmado contra la base real: la
// mayoría de los tenants tienen 1-4 leads en total), una sugerencia
// "inteligente" basada en estadística sería ruido, no señal. Reevaluar
// con IA cuando haya más volumen real por tenant (ver CLAUDE.md sección
// 97). Función pura, sin acceso a DB, para poder testearla aislada.
function getFunnelSuggestion({ totalLeads, coldCount, hotCount, totalApptCount }) {
    if (totalLeads === 0) {
        return 'Todavía no te llegó ningún lead. Confirmá que tu canal esté bien conectado y que los clientes tengan forma de encontrar tu bot (link, QR, difusión).';
    }
    // Muestra mínima para no sacar conclusiones de 1-2 leads sueltos.
    const MIN_SAMPLE = 5;
    const COLD_RATIO_THRESHOLD = 0.7;
    if (totalLeads >= MIN_SAMPLE && hotCount === 0 && (coldCount / totalLeads) >= COLD_RATIO_THRESHOLD) {
        return 'La mayoría de tus leads quedan fríos y ninguno se calienta. Podría ser útil revisar cómo comunicás tu oferta o precio -- muchos clientes preguntan y no vuelven a escribir.';
    }
    if (hotCount > 0 && totalApptCount === 0) {
        return `Tenés ${hotCount} lead${hotCount > 1 ? 's' : ''} caliente${hotCount > 1 ? 's' : ''} pero ningún turno agendado todavía. Puede ser el momento de revisar tu proceso de cierre -- ¿el bot está ofreciendo la llamada/turno de forma clara?`;
    }
    return null;
}

// 3 agosto 2026: pedido explícito del dueño -- avisar en el mail a los
// clientes que usan Baileys (WhatsApp Web/QR) si su bot quedó
// desconectado. `updateSessionStatus()` (sessionLifecycle.js) usa
// `'disconnected'` para un logout real y `fatal_error_<code>` cuando
// Baileys agota los reintentos automáticos (ver CLAUDE.md sección 87,
// bot "DR MIGUEL ANGEL LOPEZ" que estuvo 13 días caído sin que nadie lo
// notara) -- `'connecting'`/`'qr_ready'` son estados de transición
// normales, no ameritan alerta.
function isBaileysDisconnected(status) {
    return status === 'disconnected' || (typeof status === 'string' && status.startsWith('fatal_error'));
}

async function checkDailySummary(tenantIds, sessionCache, rulesByTenant) {
    // El filtro "todavía no se mandó resumen o ya pasó el gap" se aplica en
    // JS (no en la query) porque el volumen de tenants habilitados en esta
    // fase es bajo y simplifica evitar un `or()` sobre una columna recién
    // agregada.
    const { data: allSettings, error } = await db()
        .from('business_settings')
        .select('tenant_id, last_followup_summary_at')
        .in('tenant_id', tenantIds);

    if (error) {
        console.error('[FollowUpAgent] Error consultando business_settings para el resumen:', error.message);
        return;
    }

    for (const s of allSettings || []) {
        const tr = rulesFor(rulesByTenant, s.tenant_id);
        const summaryCutoff = Date.now() - tr.DAILY_SUMMARY_MIN_GAP_HOURS * 3600000;
        if (s.last_followup_summary_at && new Date(s.last_followup_summary_at).getTime() > summaryCutoff) continue;

        const { data: instances } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, company_name, owner_email')
            .eq('tenant_id', s.tenant_id)
            .limit(1);
        const session = instances?.[0];
        if (!session?.owner_email) continue;

        // 3 agosto 2026: el filtro original usaba 'cold' en minúscula --
        // `leadProcessor.js` siempre escribe la temperatura en MAYÚSCULA
        // (`COLD`/`WARM`/`HOT`), así que este contador nunca matcheaba
        // ningún lead real desde que se escribió (confirmado contra la
        // base real: 0 con 'cold', 23 con 'COLD'). Corregido, y se agrega
        // el conteo de leads calientes -- pedido explícito del dueño.
        const [{ count: coldCount }, { count: hotCount }, { count: apptCount }, { count: totalLeadsCount }, { count: totalApptCount }] = await Promise.all([
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).eq('temperature', 'COLD'),
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).eq('temperature', 'HOT'),
            db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).in('status', ['pending', 'no-show']),
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id),
            // Sin filtro de status -- a diferencia de `apptCount` de arriba
            // (pendientes/no-show, para la línea de seguimiento), acá se
            // necesita saber si ALGUNA VEZ se agendó un turno, sin importar
            // su estado actual, para juzgar si los leads calientes están
            // convirtiendo a una llamada real.
            db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id)
        ]);

        const funnelSuggestion = getFunnelSuggestion({
            totalLeads: totalLeadsCount || 0,
            coldCount: coldCount || 0,
            hotCount: hotCount || 0,
            totalApptCount: totalApptCount || 0
        });
        const funnelLine = funnelSuggestion ? `\n\n💡 ${funnelSuggestion}` : '';
        const funnelHtml = funnelSuggestion ? `<p>💡 ${funnelSuggestion}</p>` : '';

        // Chequea TODAS las instancias Baileys del tenant (no solo la
        // primera, dado que un tenant Enterprise puede tener varios bots
        // -- sección 36, multi-bot real) -- cualquiera desconectada dispara
        // el aviso.
        const { data: baileysSessions } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, status')
            .eq('tenant_id', s.tenant_id)
            .eq('provider', 'baileys');
        const disconnectedCount = (baileysSessions || []).filter(b => isBaileysDisconnected(b.status)).length;
        const disconnectedLine = disconnectedCount > 0
            ? `\n\n⚠️ ${disconnectedCount > 1 ? `${disconnectedCount} de tus bots de WhatsApp están desconectados` : 'Tu bot de WhatsApp está desconectado'} y no está respondiendo a tus clientes -- entrá a tu panel y volvé a escanear el código QR para reconectarlo.`
            : '';
        const disconnectedHtml = disconnectedCount > 0
            ? `<p>⚠️ ${disconnectedCount > 1 ? `<strong>${disconnectedCount}</strong> de tus bots de WhatsApp están desconectados` : '<strong>Tu bot de WhatsApp está desconectado</strong>'} y no está respondiendo a tus clientes -- entrá a tu panel y volvé a escanear el código QR para reconectarlo.</p>`
            : '';

        // "sugiriendo los cambios del prompt maestro" -- si el loop de
        // aprendizaje continuo (Fase B, promptRefinementService.js) ya
        // dejó una sugerencia de prompt esperando revisión para algún bot
        // de este tenant, se menciona acá en vez de mandar un email
        // aparte -- el dueño la aprueba/rechaza desde el mismo lugar de
        // siempre (ConfigTab -> Regenerar Kernel / PromptRefinementPanel,
        // o el link firmado que ya manda promptRefinementService.js).
        const { data: pendingRefinements } = await db()
            .from('prompt_refinement_queue')
            .select('id')
            .eq('tenant_id', s.tenant_id)
            .eq('status', 'pending');
        const refinementCount = pendingRefinements?.length || 0;

        const refinementLine = refinementCount > 0
            ? `\n\n🧠 Alex IO detectó ${refinementCount} sugerencia${refinementCount > 1 ? 's' : ''} de mejora para el prompt de tu bot, basada en conversaciones reales -- revisala en tu panel de ALEX IO.`
            : '';
        const refinementHtml = refinementCount > 0
            ? `<p>🧠 Alex IO detectó <strong>${refinementCount}</strong> sugerencia${refinementCount > 1 ? 's' : ''} de mejora para el prompt de tu bot, basada en conversaciones reales -- revisala en tu panel de ALEX IO.</p>`
            : '';

        await notifyOwner({
            to: session.owner_email,
            subject: disconnectedCount > 0
                ? `⚠️ Tu bot de WhatsApp está desconectado -- ${session.company_name || 'tu negocio'}`
                : `📋 Resumen diario de seguimiento -- ${session.company_name || 'tu negocio'}`,
            text: `${disconnectedCount > 0 ? disconnectedLine.trim() + '\n\n' : ''}Tenés ${hotCount || 0} leads calientes, ${coldCount || 0} leads fríos y ${apptCount || 0} turnos pendientes/no-show que el agente de seguimiento está gestionando.${refinementLine}${funnelLine}`,
            html: `${disconnectedCount > 0 ? disconnectedHtml : ''}<p>Tenés <strong>${hotCount || 0}</strong> leads calientes, <strong>${coldCount || 0}</strong> leads fríos y <strong>${apptCount || 0}</strong> turnos pendientes/no-show que el agente de seguimiento está gestionando.</p>${refinementHtml}${funnelHtml}`,
            tenantId: s.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de resumen:', e.message));

        // Notificación en el dashboard con el mismo contenido del email +
        // cuántos leads contactó el propio agente en el período -- pedido
        // explícito del dueño ("cuantos lead contacto y el seguimiento").
        // Reusa campaign_jobs (logCampaignJob() ya audita cada envío del
        // agente ahí, campaign_id = 'followup-agent-<fecha>') en vez de
        // llevar un contador aparte.
        const sinceLastSummary = s.last_followup_summary_at || new Date(Date.now() - tr.DAILY_SUMMARY_MIN_GAP_HOURS * 3600000).toISOString();
        const { count: contactedCount } = await db()
            .from('campaign_jobs')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', s.tenant_id)
            .like('campaign_id', 'followup-agent-%')
            .eq('status', 'sent')
            .gte('created_at', sinceLastSummary);

        createNotification({
            tenantId: s.tenant_id,
            type: 'followup_digest',
            title: disconnectedCount > 0 ? '⚠️ Tu bot de WhatsApp está desconectado' : '📋 Resumen de seguimiento',
            message: `El agente contactó a ${contactedCount || 0} lead${contactedCount === 1 ? '' : 's'} desde el último resumen. Tenés ${hotCount || 0} calientes, ${coldCount || 0} fríos y ${apptCount || 0} turnos pendientes.${funnelSuggestion ? ` ${funnelSuggestion}` : ''}`,
            link: 'leads'
        });

        const { error: summaryMarkErr } = await db().from('business_settings').update({ last_followup_summary_at: new Date().toISOString() }).eq('tenant_id', s.tenant_id);
        if (summaryMarkErr) {
            // Mismo criterio: email/notificación interna al dueño podría
            // repetirse en el próximo poll -- molesto, no un riesgo de
            // dato/plata. Se loguea, no se tira.
            logFollowUpWriteError('No se pudo marcar last_followup_summary_at (puede repetirse el resumen diario)', 'business_settings', s.tenant_id, summaryMarkErr);
        }
    }
}

// --- Ítem 7 (Fase 3): detección de intención de baja -- SOLO alerta
// interna al dueño, nunca le escribe directo al lead. Usa la tabla real
// `messages` (tenant_id + remote_jid + direction, confirmado por grep en
// whatsappSaas.js -- no la `conversations`/`messages` de SaaS_Schema.sql,
// que es un diseño viejo sin uso real). ---

async function checkChurnIntent(tenantIds, sessionCache, rulesByTenant) {
    const looseChurnCooldownCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'CHURN_ALERT_COOLDOWN_DAYS', 'min') * 86400000).toISOString();
    const recentActivityCutoff = new Date(Date.now() - 3 * 86400000).toISOString();

    const { data: leads, error } = await db()
        .from('leads')
        .select('id, tenant_id, instance_id, remote_jid, name, last_message_at, churn_alerted_at')
        .in('tenant_id', tenantIds)
        .gte('last_message_at', recentActivityCutoff)
        .or(`churn_alerted_at.is.null,churn_alerted_at.lt.${looseChurnCooldownCutoff}`)
        .limit(100);

    if (error) {
        console.error('[FollowUpAgent] Error consultando leads para intención de baja:', error.message);
        return;
    }

    for (const lead of leads || []) {
        const tr = rulesFor(rulesByTenant, lead.tenant_id);
        if (lead.churn_alerted_at && new Date(lead.churn_alerted_at).getTime() >= Date.now() - tr.CHURN_ALERT_COOLDOWN_DAYS * 86400000) continue;

        const { data: recentMessages } = await db()
            .from('messages')
            .select('content')
            .eq('tenant_id', lead.tenant_id)
            .eq('remote_jid', lead.remote_jid)
            .eq('direction', 'INBOUND')
            .order('created_at', { ascending: false })
            .limit(5);

        const texts = (recentMessages || []).map(m => m.content).filter(Boolean).reverse();
        if (texts.length === 0) continue;

        const { companyName, ownerEmail } = await getCompanyName(lead.instance_id, sessionCache);
        if (!ownerEmail) continue;

        const classification = await classifyChurnRisk(texts, companyName);
        if (!classification) continue; // falló la clasificación -- reintentar el próximo ciclo, no marcar como evaluado

        if (!classification.at_risk) {
            // Sin riesgo detectado -- si falla, el lead se re-clasifica en
            // el próximo poll (vuelve a llamar classifyChurnRisk, un gasto
            // de IA de más, no un riesgo de dato/plata). Se loguea, no se
            // tira.
            const { error: notAtRiskErr } = await db().from('leads').update({ churn_alerted_at: new Date().toISOString() }).eq('id', lead.id);
            if (notAtRiskErr) logFollowUpWriteError('No se pudo marcar churn_alerted_at (sin riesgo) -- se re-clasificará de más', 'leads', lead.id, notAtRiskErr);
            continue;
        }

        await notifyOwner({
            to: ownerEmail,
            subject: `⚠️ Posible intención de baja -- ${lead.name || 'un cliente'} en ${companyName || 'tu negocio'}`,
            text: `${lead.name || 'Un cliente'} mostró señales de querer irse: ${classification.reason}. Te recomendamos contactarlo antes de perderlo.`,
            html: `<p><strong>${lead.name || 'Un cliente'}</strong> mostró señales de querer irse: ${classification.reason}</p><p>Te recomendamos contactarlo antes de perderlo.</p>`,
            tenantId: lead.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de intención de baja:', e.message));

        const { error: churnAlertErr } = await db().from('leads').update({ churn_alerted_at: new Date().toISOString() }).eq('id', lead.id);
        if (churnAlertErr) {
            // Email interno al dueño ya se mandó -- si esto falla, el
            // próximo poll puede repetir la misma alerta para el mismo
            // lead. Molesto, no un riesgo de dato/plata. Se loguea, no se
            // tira.
            logFollowUpWriteError('No se pudo marcar churn_alerted_at (puede repetirse la alerta de baja)', 'leads', lead.id, churnAlertErr);
        }
    }
}

// --- Ítems 11+13+14 consolidados (Fase 3): post-consulta / seguimiento
// clínico / NPS -- mismo disparador (cita completada), mismo contenido de
// fondo (¿cómo te fue? + calificación). NO se manda solo -- se encola
// para que el dueño apruebe (server/routes/followupApproval.js) porque
// toca la experiencia clínica/de satisfacción del cliente. ---

async function checkPostConsultCheckIn(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseDelayDeadline = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'POST_CONSULT_CHECKIN_DELAY_HOURS', 'min') * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_id, customer_name, customer_phone, start_time, status, checkin_queued_at, services(name), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .eq('status', 'confirmed')
        .lt('start_time', looseDelayDeadline)
        .is('checkin_queued_at', null)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando check-ins post-consulta:', error.message);
        return;
    }

    for (const apt of appts || []) {
        const tr = rulesFor(rulesByTenant, apt.tenant_id);
        if (new Date(apt.start_time).getTime() >= Date.now() - tr.POST_CONSULT_CHECKIN_DELAY_HOURS * 3600000) continue;

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        // 17 nov 2026 (CP1, ampliado): failClosed -- si no se puede
        // verificar, NO se marca checkin_queued_at (eso es lo que saca al
        // turno del filtro `.is('checkin_queued_at', null)` de arriba), así
        // que simplemente vuelve a entrar en la próxima corrida sin que
        // nadie tenga que reintentar nada a mano.
        let optedOut;
        try {
            optedOut = await optOutService.isOptedOut(apt.tenant_id, 'whatsapp', phone, { failClosed: true });
        } catch (e) {
            console.warn(`[FollowUpAgent] Opt-out no verificable para turno ${apt.id} (se reintenta en la próxima corrida): ${e.message}`);
            continue;
        }
        if (optedOut) {
            // No se encoló nada -- si falla, el próximo poll vuelve a
            // chequear opt-out para el mismo turno (seguro, el opt-out lo
            // bloquea de nuevo igual). Se loguea, no se tira.
            const { error: optOutMarkErr } = await db().from('appointments').update({ checkin_queued_at: new Date().toISOString() }).eq('id', apt.id);
            if (optOutMarkErr) logFollowUpWriteError('No se pudo marcar checkin_queued_at (opt-out)', 'appointments', apt.id, optOutMarkErr);
            continue;
        }

        const { companyName, ownerEmail } = await getCompanyName(apt.instance_id, sessionCache);
        const reason = `Preguntarle cómo le fue con su ${apt.services?.name || 'turno'}, tono cálido, y pedirle que califique la experiencia del 1 al 10 en el mismo mensaje`;
        const { customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        if (message) {
            await enqueueApproval({
                tenantId: apt.tenant_id,
                itemType: 'post_consult_checkin',
                leadId: apt.customer_id,
                appointmentId: apt.id,
                instanceId: apt.instance_id,
                phone,
                draftMessage: message,
                lastMessageAt: apt.leads?.last_message_at || null,
                ownerEmail,
                companyName,
                expiresHours: tr.APPROVAL_QUEUE_EXPIRY_HOURS
            });
        }

        // 18 nov 2026 (A18, tanda 2): el sitio más delicado de este
        // archivo. Si `message` existía, enqueueApproval() YA creó un
        // ítem en la cola + mandó el email de aprobación al dueño. Si
        // este update falla, checkin_queued_at queda null -- el próximo
        // poll vuelve a entrar a este mismo turno (pasa el filtro
        // `.is('checkin_queued_at', null)` de la query de arriba) y llama
        // enqueueApproval() DE NUEVO: un segundo ítem duplicado en la
        // cola + un segundo email con links de aprobación distintos para
        // la MISMA cita. Si el dueño aprueba los dos, el check-in se le
        // manda dos veces al cliente. Se loguea fuerte + se notifica.
        const { error: checkinMarkErr } = await db().from('appointments').update({ checkin_queued_at: new Date().toISOString() }).eq('id', apt.id);
        if (checkinMarkErr) {
            logFollowUpWriteError('No se pudo marcar checkin_queued_at tras encolar la aprobación', 'appointments', apt.id, checkinMarkErr);
            if (message) {
                try {
                    createNotification({
                        tenantId: apt.tenant_id,
                        type: 'followup_mark_sent_failed',
                        title: '⚠️ Check-in post-consulta encolado dos veces (riesgo)',
                        message: `Se encoló una aprobación de check-in para ${phone} pero no se pudo marcar el turno como procesado (id ${apt.id}). Puede duplicarse en el próximo ciclo -- revisar la cola de aprobación.`,
                        link: 'followups'
                    });
                } catch (notifyErr) {
                    console.warn('[FollowUpAgent] No se pudo mandar la notificación de checkin duplicado:', notifyErr.message);
                }
            }
        }
    }
}

module.exports = {
    checkStaleEscalation,
    checkDailySummary,
    checkChurnIntent,
    checkPostConsultCheckIn,
    getFunnelSuggestion,
    isBaileysDisconnected
};
