// whatsappGroupService.js -- 1 septiembre 2026
//
// El bot de WhatsApp (Baileys) participando en grupos: responde cuando lo
// @mencionan (mismo prompt/IA real del bot), comparte contenido propio de
// tanto en tanto, y avisa (nunca expulsa) ante palabras prohibidas. Ver
// CLAUDE.md sección 125 y el plan aprobado en
// C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md.
//
// Diseño confirmado explícitamente con el dueño: el bot NO necesita ser
// admin del grupo para nada de esto -- avisar y postear contenido son
// acciones de un miembro normal. Expulsar/borrar mensajes quedó
// explícitamente fuera de alcance de esta versión (requeriría que un
// humano suba al bot a admin, y ni siquiera eso se puede automatizar
// desde Baileys -- no hay ningún endpoint para auto-promoverse).
//
// Se engancha como un SEGUNDO listener de 'messages.upsert' en
// connectToWhatsApp() (whatsappSaas.js), sin tocar handleQRMessage() ni
// el motor de conexión -- Node's EventEmitter soporta múltiples
// listeners del mismo evento sin conflicto.

const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../supabaseClient');
const { loadInstanceConfig } = require('../instanceLoader');
const { callSequentialFallback } = require('../llmProviderCaller');
const { FALLBACK_CHAINS } = require('../../config/aiModels');
const { notifyOwner } = require('../ownerNotifyService');
const { logBotEvent } = require('./botTelemetry');
const { whatsappSockets } = require('./whatsappRuntimeState');

const db = () => supabaseAdmin || supabase;

// Cooldown en memoria por (groupJid, senderJid) para no avisar en ráfaga
// al mismo emisor -- ephemeral, se resetea con el proceso, mismo criterio
// ya usado por conversationMemory (whatsappRuntimeState.js) para estado
// no crítico que no necesita sobrevivir un restart.
const WARNING_COOLDOWN_MS = 5 * 60 * 1000;
const lastWarningAt = new Map(); // key: `${groupJid}|${senderJid}`

// Importar contactos como leads, gradual (pedido explícito, 11 sep 2026):
// lotes chicos con pausa real entre cada uno, en vez de un upsert masivo
// de golpe -- mismo criterio que el anti-ban de campañas (sección 122).
const IMPORT_BATCH_SIZE = 25;
const IMPORT_BATCH_DELAY_MS = 1200;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Cache en memoria por instanceId (mismo criterio de TTL-por-proceso ya
// usado en followUpAgentService.js's getSessionInfo) -- owner_email/
// company_name no cambian seguido, no vale la pena una query por cada
// palabra prohibida detectada.
const ownerInfoCache = new Map();
async function getOwnerInfo(instanceId) {
    if (ownerInfoCache.has(instanceId)) return ownerInfoCache.get(instanceId);
    const { data } = await db()
        .from('whatsapp_sessions')
        .select('company_name, owner_email')
        .eq('instance_id', instanceId)
        .maybeSingle();
    const info = { companyName: data?.company_name || null, ownerEmail: data?.owner_email || null };
    ownerInfoCache.set(instanceId, info);
    return info;
}

async function getGroupSettings(instanceId, groupJid) {
    if (!isSupabaseEnabled) return null;
    const { data, error } = await db()
        .from('whatsapp_group_settings')
        .select('*')
        .eq('instance_id', instanceId)
        .eq('group_jid', groupJid)
        .maybeSingle();
    if (error) {
        console.warn(`[WhatsAppGroup] Error leyendo config de ${groupJid}:`, error.message);
        return null;
    }
    return data;
}

function matchesBannedWord(text, bannedWords) {
    if (!text || !Array.isArray(bannedWords) || bannedWords.length === 0) return null;
    const normalized = text.toLowerCase();
    for (const word of bannedWords) {
        const w = String(word || '').trim().toLowerCase();
        if (!w) continue;
        const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (re.test(normalized)) return w;
    }
    return null;
}

function extractInviteCode(inviteLink) {
    if (!inviteLink) return null;
    const match = String(inviteLink).match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]+)/i);
    return match ? match[1] : null;
}

function extractMessageText(msg) {
    return msg.message?.conversation
        || msg.message?.extendedTextMessage?.text
        || msg.message?.imageMessage?.caption
        || null;
}

async function draftGroupContentPost(botConfig) {
    const systemPrompt = `Sos el asistente de WhatsApp del negocio "${botConfig.bot_name || 'este negocio'}", participando en un grupo real de WhatsApp con clientes/contactos.
Generá UN solo mensaje breve (máximo 300 caracteres) que aporte valor real al grupo -- un tip, una novedad, o algo útil relacionado al negocio. No inventes datos (precios, promos, fechas) que no te dieron. Sonar como un mensaje real de alguien del equipo, sin saludo genérico tipo "¡Hola a todos!". Sin markdown, máximo 1 emoji.
Respondé ÚNICAMENTE con el texto del mensaje final, sin comillas ni explicación.${botConfig.customPrompt ? `\n\nCONTEXTO REAL DEL NEGOCIO:\n${botConfig.customPrompt}` : ''}`;

    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI_THEN_DEEPSEEK,
        systemPrompt,
        'Generá el mensaje de valor para el grupo.',
        { maxTokens: 150, timeout: 15000 }
    );

    if (!result) {
        console.error('[WhatsAppGroup] Falló la redacción de contenido con los 3 proveedores.');
        return null;
    }
    return result.text.trim();
}

// Llamado desde un segundo listener de 'messages.upsert' -- nunca toca
// handleQRMessage() ni el flujo de conversación 1:1 normal.
async function handleGroupMessage(sock, msg, instanceId) {
    if (!msg.message || msg.key.fromMe) return;
    const groupJid = msg.key.remoteJid;
    if (!groupJid || !groupJid.endsWith('@g.us')) return;

    const senderJid = msg.key.participant || msg.key.remoteJid;
    const text = extractMessageText(msg);
    if (!text) return;

    const settings = await getGroupSettings(instanceId, groupJid);
    if (!settings || !settings.enabled) return; // grupo no configurado = ignorado, mismo espíritu que el gate global de hoy

    // --- Red de seguridad (mínima, a pedido explícito: solo avisar, nunca expulsar/borrar) ---
    if (settings.safety_net_enabled) {
        const hit = matchesBannedWord(text, settings.banned_words);
        if (hit) {
            const cooldownKey = `${groupJid}|${senderJid}`;
            const lastAt = lastWarningAt.get(cooldownKey) || 0;
            if (Date.now() - lastAt >= WARNING_COOLDOWN_MS) {
                lastWarningAt.set(cooldownKey, Date.now());
                try {
                    await sock.sendMessage(groupJid, {
                        text: `⚠️ @${senderJid.split('@')[0]}, ese tipo de mensaje no está permitido en este grupo.`,
                        mentions: [senderJid],
                    });
                    logBotEvent(instanceId, 'warn', `Aviso por palabra prohibida ("${hit}") en grupo ${groupJid}`, { groupJid, senderJid });
                } catch (e) {
                    console.warn(`[WhatsAppGroup] No se pudo mandar el aviso en ${groupJid}:`, e.message);
                }

                // Reporte privado al dueño del negocio (pedido explícito,
                // 11 sep 2026) -- el bot NUNCA expulsa por su cuenta, solo
                // avisa en el grupo (arriba) y le reporta en privado al
                // dueño para que decida y actúe él mismo desde WhatsApp.
                // Fire-and-forget, mismo criterio que el resto de las
                // notificaciones de este proyecto -- no bloquea el aviso
                // público si falla.
                (async () => {
                    try {
                        const { companyName, ownerEmail } = await getOwnerInfo(instanceId);
                        if (!ownerEmail) return; // sin owner_email no hay a quién reportarle -- ver notifyOwner
                        const groupLabel = settings.group_subject || groupJid;
                        const senderNumber = senderJid.split('@')[0];
                        await notifyOwner({
                            to: ownerEmail,
                            subject: `⚠️ Posible expulsión requerida en el grupo "${groupLabel}" -- ${companyName || 'tu negocio'}`,
                            text: `En el grupo "${groupLabel}" el número ${senderNumber} escribió un mensaje con contenido prohibido ("${hit}"). El bot ya le avisó en el grupo, pero no puede expulsarlo -- revisá la conversación y, si corresponde, expulsalo vos mismo desde WhatsApp.`,
                            html: `<p>En el grupo <strong>"${groupLabel}"</strong> el número <strong>${senderNumber}</strong> escribió un mensaje con contenido prohibido ("${hit}").</p><p>El bot ya le avisó en el grupo, pero no puede expulsarlo -- revisá la conversación y, si corresponde, expulsalo vos mismo desde WhatsApp.</p>`,
                            tenantId: settings.tenant_id
                        });
                    } catch (e) {
                        console.warn(`[WhatsAppGroup] No se pudo mandar el reporte privado al dueño (${groupJid}):`, e.message);
                    }
                })();
            }
            return; // un mensaje que dispara la red de seguridad no dispara además el Q&A
        }
    }

    // --- Q&A por mención ---
    if (settings.mention_qa_enabled) {
        const mentionedJids = msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
        const ownJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
        const isMentioned = ownJid && mentionedJids.some(jid => jidNormalizedUser(jid) === ownJid);
        if (!isMentioned) return;

        try {
            const instanceConfig = await loadInstanceConfig(instanceId) || {};
            const botConfig = {
                bot_name: instanceConfig.personality?.botName || instanceConfig.companyName || 'Asistente',
                customPrompt: instanceConfig.personality?.systemPrompt || instanceConfig.customPrompt || '',
                personality: instanceConfig.personality || { botName: 'Asistente' },
                tenantId: instanceConfig.tenantId,
                instanceId,
                customerId: senderJid,
            };

            const alexBrain = require('../alexBrain'); // require perezoso -- evita ciclo con whatsappSaas.js en boot
            const result = await alexBrain.generateResponse({ message: text, history: [], botConfig });
            const reply = result?.text;
            if (!reply) return;

            await sock.sendMessage(groupJid, { text: reply, mentions: [senderJid] });
            logBotEvent(instanceId, 'info', `Respondió por mención en grupo ${groupJid}`, { groupJid, senderJid });
        } catch (e) {
            console.warn(`[WhatsAppGroup] Error respondiendo por mención en ${groupJid}:`, e.message);
        }
    }
}

// --- Contenido propio periódico ---
async function checkGroupContentPosts() {
    if (!isSupabaseEnabled) return;

    const { data: rows, error } = await db()
        .from('whatsapp_group_settings')
        .select('id, tenant_id, instance_id, group_jid, content_post_cooldown_hours, last_content_post_at')
        .eq('enabled', true)
        .eq('content_posting_enabled', true);

    if (error) {
        console.error('[WhatsAppGroup] Error buscando grupos con contenido propio activo:', error.message);
        return;
    }

    for (const row of (rows || [])) {
        try {
            const cooldownMs = (row.content_post_cooldown_hours || 24) * 60 * 60 * 1000;
            const lastAt = row.last_content_post_at ? new Date(row.last_content_post_at).getTime() : 0;
            if (Date.now() - lastAt < cooldownMs) continue;

            const sock = whatsappSockets.get(row.instance_id);
            if (!sock) continue; // bot desconectado -- se reintenta en el próximo ciclo, sin loguear como error

            const instanceConfig = await loadInstanceConfig(row.instance_id) || {};
            const botConfig = {
                bot_name: instanceConfig.personality?.botName || instanceConfig.companyName || 'Asistente',
                customPrompt: instanceConfig.personality?.systemPrompt || instanceConfig.customPrompt || '',
            };

            const text = await draftGroupContentPost(botConfig);
            if (!text) continue;

            await sock.sendMessage(row.group_jid, { text });
            await db().from('whatsapp_group_settings')
                .update({ last_content_post_at: new Date().toISOString() })
                .eq('id', row.id);

            logBotEvent(row.instance_id, 'info', `Contenido propio publicado en grupo ${row.group_jid}`, { groupJid: row.group_jid });
        } catch (e) {
            console.error(`[WhatsAppGroup] Error publicando contenido en ${row.group_jid}:`, e.message);
        }
    }
}

// Resuelve la lista de participantes de un grupo a un formato genérico,
// compartido por importGroupContactsAsLeads() y por el export a CSV -- una
// sola llamada real a groupMetadata() (Baileys la devuelve completa, no
// hay forma de leerla "de a partes"), un solo criterio de teléfono
// real/opt-out para no duplicar esa lógica en 2 lugares.
//
// Mismo criterio ya establecido para chats @lid (sección 103): nunca se
// adivina un teléfono real a partir de un @lid -- se devuelve igual el
// participante, pero con `phone: null`, para que cada caller decida cómo
// tratarlo (no ensuciar el CRM ni el CSV con un LID disfrazado de número).
// Respeta opt_outs -- alguien que ya se dio de baja de este tenant nunca
// se devuelve.
async function resolveGroupParticipants({ sock, tenantId, groupJid }) {
    const metadata = await sock.groupMetadata(groupJid);
    const participants = metadata?.participants || [];
    const ownJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;

    const { data: optOutRows } = await db()
        .from('opt_outs')
        .select('user_phone')
        .eq('tenant_id', tenantId)
        .eq('channel', 'whatsapp');
    const optedOutPhones = new Set((optOutRows || []).map(r => r.user_phone));

    let skippedOptedOut = 0;
    let skippedNoPhone = 0;
    const resolved = [];

    for (const p of participants) {
        const jid = p.id;
        if (!jid) continue;
        if (ownJid && jidNormalizedUser(jid) === ownJid) continue; // nunca el propio bot

        const isRealNumber = jid.endsWith('@s.whatsapp.net');
        const phone = isRealNumber ? jid.split('@')[0].replace(/\D/g, '') : null;

        if (phone && optedOutPhones.has(phone)) {
            skippedOptedOut++;
            continue;
        }
        if (!phone) skippedNoPhone++;

        resolved.push({ jid, phone, isAdmin: !!p.admin });
    }

    return { totalParticipants: participants.length, resolved, skippedOptedOut, skippedNoPhone };
}

// --- Importar contactos del grupo como leads (pedido explícito, 11 sep
// 2026: "es para convertir en leads a grupos que ya estoy") ---
//
// Nunca pisa un lead ya existente (upsert con `ignoreDuplicates:true` --
// ON CONFLICT DO NOTHING real) para no resetear temperatura/score/etapa de
// alguien que ya viene siendo gestionado.
async function importGroupContactsAsLeads({ sock, instanceId, tenantId, groupJid, groupSubject }) {
    const groupLabel = groupSubject || groupJid;
    const { totalParticipants, resolved, skippedOptedOut, skippedNoPhone } =
        await resolveGroupParticipants({ sock, tenantId, groupJid });

    const rows = resolved.map(({ jid, phone }) => ({
        tenant_id: tenantId,
        instance_id: instanceId,
        remote_jid: jid,
        phone,
        temperature: 'COLD',
        stage: 'new',
        tags: [`grupo:${groupLabel}`],
    }));

    // Gradual, a pedido explícito del dueño (11 sep 2026): en vez de un solo
    // upsert masivo de golpe, se escribe en lotes chicos con una pausa real
    // entre cada uno -- mismo espíritu que el anti-ban de Campañas (sección
    // 122), aunque acá no se manda ningún mensaje, solo se evita que la
    // actividad del bot se vea como una ráfaga de golpe.
    let newLeadsCreated = 0;
    for (let i = 0; i < rows.length; i += IMPORT_BATCH_SIZE) {
        const batch = rows.slice(i, i + IMPORT_BATCH_SIZE);
        const { data: inserted, error } = await db()
            .from('leads')
            .upsert(batch, { onConflict: 'tenant_id,remote_jid', ignoreDuplicates: true })
            .select('id');
        if (error) throw error;
        newLeadsCreated += inserted?.length || 0;
        if (i + IMPORT_BATCH_SIZE < rows.length) await sleep(IMPORT_BATCH_DELAY_MS);
    }

    const { error: touchErr } = await db()
        .from('whatsapp_group_settings')
        .update({ contacts_last_imported_at: new Date().toISOString() })
        .eq('instance_id', instanceId)
        .eq('group_jid', groupJid);
    if (touchErr) console.warn(`[WhatsAppGroup] No se pudo actualizar contacts_last_imported_at (¿corriste 53_GROUP_CONTACTS_IMPORT_CONSENT.sql?):`, touchErr.message);

    logBotEvent(instanceId, 'info', `Importados ${newLeadsCreated} leads nuevos del grupo "${groupLabel}"`, { groupJid, totalParticipants, newLeadsCreated, skippedOptedOut });

    return {
        totalParticipants,
        newLeadsCreated,
        alreadyExisted: rows.length - newLeadsCreated,
        skippedOptedOut,
        skippedNoPhone,
    };
}

// --- Exportar participantes del grupo a un CSV, en tandas cada 10 min
// (pedido explícito, 12 sep 2026: "no mezclar con los de CRM") ---
//
// Aclaración honesta: `groupMetadata()` ya trae la lista COMPLETA en una
// sola llamada -- no hay forma de leerla "de a partes" desde WhatsApp. Lo
// que se fracciona en el tiempo es el ARMADO de las filas del CSV
// (`processCsvExportBatch`, llamado por el procesador de 10 min), para no
// generar un pico de escritura de golpe. Nunca toca la tabla `leads`.
const CSV_EXPORT_BATCH_SIZE = 50;

async function startGroupCsvExportJob({ sock, tenantId, instanceId, groupJid, groupSubject }) {
    const groupLabel = groupSubject || groupJid;
    const { totalParticipants, resolved } = await resolveGroupParticipants({ sock, tenantId, groupJid });

    const isDone = resolved.length === 0;
    const { data, error } = await db()
        .from('whatsapp_group_csv_exports')
        .insert({
            tenant_id: tenantId,
            instance_id: instanceId,
            group_jid: groupJid,
            group_subject: groupLabel,
            status: isDone ? 'completed' : 'pending',
            participants_pending: resolved,
            processed_rows: [],
            total_participants: totalParticipants,
            processed_count: 0,
            ...(isDone ? { completed_at: new Date().toISOString() } : {}),
        })
        .select('id')
        .single();
    if (error) throw error;

    logBotEvent(instanceId, 'info', `Export CSV iniciado para el grupo "${groupLabel}" (${totalParticipants} participantes)`, { groupJid, totalParticipants });
    return { jobId: data.id, totalParticipants };
}

async function processCsvExportBatch(job) {
    const pending = Array.isArray(job.participants_pending) ? job.participants_pending : [];
    if (pending.length === 0) return; // ya completo -- checkGroupCsvExportJobs no debería traer esta fila de nuevo

    const batch = pending.slice(0, CSV_EXPORT_BATCH_SIZE);
    const remaining = pending.slice(CSV_EXPORT_BATCH_SIZE);
    const processedRows = [...(Array.isArray(job.processed_rows) ? job.processed_rows : []), ...batch];
    const isDone = remaining.length === 0;

    const { error } = await db().from('whatsapp_group_csv_exports')
        .update({
            participants_pending: remaining,
            processed_rows: processedRows,
            processed_count: processedRows.length,
            status: isDone ? 'completed' : 'running',
            updated_at: new Date().toISOString(),
            ...(isDone ? { completed_at: new Date().toISOString() } : {}),
        })
        .eq('id', job.id);
    if (error) throw error;

    logBotEvent(job.instance_id, 'info', `Tanda de export CSV procesada (${processedRows.length}/${job.total_participants}) -- grupo ${job.group_jid}`, { groupJid: job.group_jid, jobId: job.id });
}

async function checkGroupCsvExportJobs() {
    if (!isSupabaseEnabled) return;

    const { data: jobs, error } = await db()
        .from('whatsapp_group_csv_exports')
        .select('*')
        .in('status', ['pending', 'running']);

    if (error) {
        console.error('[WhatsAppGroup] Error buscando exports de CSV pendientes:', error.message);
        return;
    }

    for (const job of (jobs || [])) {
        try {
            await processCsvExportBatch(job);
        } catch (e) {
            console.error(`[WhatsAppGroup] Error procesando tanda de export CSV (job ${job.id}):`, e.message);
            await db().from('whatsapp_group_csv_exports')
                .update({ status: 'failed', error_message: e.message })
                .eq('id', job.id);
        }
    }
}

let csvExportInterval = null;
function startGroupCsvExportProcessor(intervalMs = 10 * 60 * 1000) {
    if (csvExportInterval) clearInterval(csvExportInterval);
    csvExportInterval = setInterval(() => {
        checkGroupCsvExportJobs().catch(e => console.error('[WhatsAppGroup] Error en ciclo de export CSV:', e.message));
    }, intervalMs);
    csvExportInterval.unref();
    console.log(`[WhatsAppGroup] Procesador de export CSV de grupos iniciado (intervalo: ${intervalMs}ms)`);
}

function stopGroupCsvExportProcessor() {
    if (csvExportInterval) {
        clearInterval(csvExportInterval);
        csvExportInterval = null;
    }
}

let pollingInterval = null;
function startWhatsAppGroupContentProcessor(intervalMs = 30 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        checkGroupContentPosts().catch(e => console.error('[WhatsAppGroup] Error en ciclo de contenido propio:', e.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[WhatsAppGroup] Procesador de contenido propio de grupos iniciado (intervalo: ${intervalMs}ms)`);
}

function stopWhatsAppGroupContentProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
    }
}

module.exports = {
    getGroupSettings,
    matchesBannedWord,
    extractInviteCode,
    handleGroupMessage,
    draftGroupContentPost,
    checkGroupContentPosts,
    importGroupContactsAsLeads,
    startWhatsAppGroupContentProcessor,
    stopWhatsAppGroupContentProcessor,
    startGroupCsvExportJob,
    checkGroupCsvExportJobs,
    startGroupCsvExportProcessor,
    stopGroupCsvExportProcessor,
};
