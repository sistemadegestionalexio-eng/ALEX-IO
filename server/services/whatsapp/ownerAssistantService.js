/**
 * server/services/whatsapp/ownerAssistantService.js
 *
 * Asistente interno del dueño de cada tenant -- si el número que le
 * escribe al bot Baileys coincide con business_settings.owner_admin_phone
 * (cargado por el propio tenant, ver FollowUpPanel.jsx), el mensaje NO
 * pasa por el flujo normal de cliente (nunca llega a alexBrain con el
 * prompt de ventas del negocio) -- se desvía acá.
 *
 * Restringido a Baileys en v1, enganchado desde handleQRMessage()
 * (services/whatsappSaas.js) -- no toca messageRouter.js (el pipeline
 * compartido de Telegram/LINE/Discord/Meta/WebChat).
 */
const axios = require('axios');
const { spawn } = require('child_process');
const { supabase, supabaseAdmin } = require('../supabaseClient');
const { callSequentialFallback } = require('../llmProviderCaller');
const { FALLBACK_CHAINS, OPENAI_TO_DEEPGRAM_VOICE, DEFAULT_DEEPGRAM_VOICE, DEEPGRAM_VOICE_ENABLED } = require('../../config/aiModels');
const { isWolfConfigured, callWolfTurn, confirmWolfApproval } = require('./wolfClient');

const db = () => supabaseAdmin || supabase;

/**
 * "Voz de Jarbi" (13 nov 2026) -- el dueño pidió explícitamente que Jarbi
 * hable, mismo criterio que Jarvis en la película. Reusa
 * BaileysAdapter.sendVoiceNote() en sustancia (acá mandamos directo por
 * `sock` porque YA lo tenemos -- no hace falta la vuelta HTTP por
 * /api/saas/messages/send-voice, esa ruta queda para callers sin acceso
 * directo al socket, ej. Wolf mandando un mensaje proactivo).
 * 23 dic 2026: gpt-4o-mini-tts se retira 6 ene 2027 (confirmado contra
 * developers.openai.com/api/docs/deprecations) y su reemplazo oficial,
 * gpt-realtime-2.1-mini, NO soporta /v1/audio/speech (exige websocket) --
 * migrado a Deepgram Aura-2 (mismo proveedor que el resto de TTS del
 * proyecto, ver config/aiModels.js).
 */
const JARBI_VOICE_REPLIES_ENABLED = process.env.JARBI_VOICE_REPLIES_ENABLED !== 'false';
// 'cedar' -- voz más nueva y de mejor calidad de OpenAI (grave, cálida), mejor
// encaje para un asistente tipo Jarvis que 'onyx'. Override con JARBI_VOICE.
// Traducida a Deepgram vía OPENAI_TO_DEEPGRAM_VOICE (config/aiModels.js).
const JARBI_VOICE = process.env.JARBI_VOICE || 'cedar';

async function generateSpeechMp3(text) {
    if (!text) return null;
    // 25 dic 2026: voz nueva (Deepgram) en paralelo detrás de
    // DEEPGRAM_VOICE_ENABLED (apagado por defecto, ver aiModels.js) -- el
    // lanzamiento no depende de tener DEEPGRAM_API_KEY en producción.
    if (!DEEPGRAM_VOICE_ENABLED) {
        const apiKey = (process.env.OPENAI_KEY || process.env.OPENAI_API_KEY || '').trim();
        if (!apiKey) return null;
        try {
            const res = await axios.post(
                'https://api.openai.com/v1/audio/speech',
                { model: 'gpt-4o-mini-tts', input: text.slice(0, 4000), voice: JARBI_VOICE, response_format: 'mp3' },
                { headers: { Authorization: `Bearer ${apiKey}` }, responseType: 'arraybuffer', timeout: 20000 }
            );
            return Buffer.from(res.data);
        } catch (err) {
            console.warn('⚠️ [OwnerAssistant] TTS de Jarbi falló (sigue solo con texto):', err.message);
            return null;
        }
    }
    try {
        const { synthesizeWithDeepgram } = require('../adapters/deepgram');
        const deepgramVoiceId = OPENAI_TO_DEEPGRAM_VOICE[JARBI_VOICE.toLowerCase()] || DEFAULT_DEEPGRAM_VOICE;
        return await synthesizeWithDeepgram(text, deepgramVoiceId);
    } catch (err) {
        console.warn('⚠️ [OwnerAssistant] TTS de Jarbi falló (sigue solo con texto):', err.message);
        return null;
    }
}

/**
 * "Voz propia" de Jarbi (13 nov 2026, etapa 2 del roadmap, adelantada a
 * pedido explícito del dueño) -- la PC del dueño con GPU real corre
 * VibeVoice-community (1.5B) detrás de un DDNS, y acá se la consulta
 * PRIMERO; si no responde a tiempo (apagada, sin internet, lo que sea)
 * se cae automático a generateSpeechMp3() (voz de stock de OpenAI, ya
 * en producción) -- mismo principio de cascada que ya se usa en todo el
 * ecosistema (el cascade de LLMs de Wolf, los providers de kika), para
 * que la falta de disponibilidad de una PC casera nunca tumbe la voz.
 *
 * Contrato con el servidor de la PC (ver el script aparte que corre
 * ahí): POST {JARBI_HOME_GPU_URL}/clone, body {text}, header
 * Authorization: Bearer {JARBI_HOME_GPU_TOKEN}, devuelve el audio
 * (mp3) crudo en el body.
 */
async function generateSpeechFromHomeGpu(text) {
    const url = (process.env.JARBI_HOME_GPU_URL || '').trim();
    const token = (process.env.JARBI_HOME_GPU_TOKEN || '').trim();
    if (!url || !token || !text) return null;
    const timeoutMs = Number(process.env.JARBI_HOME_GPU_TIMEOUT_MS || 15000);
    try {
        const res = await axios.post(
            `${url.replace(/\/+$/, '')}/clone`,
            { text: text.slice(0, 4000) },
            { headers: { Authorization: `Bearer ${token}` }, responseType: 'arraybuffer', timeout: timeoutMs }
        );
        return Buffer.from(res.data);
    } catch (err) {
        console.warn('⚠️ [OwnerAssistant] Voz propia (PC del dueño) no respondió a tiempo, cae a la voz de OpenAI:', err.message);
        return null;
    }
}

/** Cascada real: PC del dueño primero, OpenAI como respaldo. */
async function generateJarbiVoice(text) {
    return (await generateSpeechFromHomeGpu(text)) || (await generateSpeechMp3(text));
}

/**
 * Ecualizador (13 nov 2026, pedido del dueño: "le falta un ecualizador
 * como tiene ElevenLabs"). No es el mismo mecanismo que ElevenLabs (el
 * de ellos es parte de su propio modelo entrenado, no un filtro aparte)
 * -- esto es post-procesamiento real de audio con ffmpeg, aplicable a
 * CUALQUIER fuente (la voz de stock de OpenAI hoy, o la voz propia del
 * dueño el día que esté lista), reusando `ffmpeg-static` que YA está
 * instalado y funcionando en este mismo server (ver index.js, la razón
 * original era que Baileys lo necesita para ptt:true).
 *
 * Cadena aplicada, criterio estándar de voz/podcast:
 * - highpass 80Hz: saca grave sin información (ruido de fondo, zumbido).
 * - +2dB ~200Hz: calidez, sin que suene "a caja".
 * - +3dB ~3kHz: presencia/claridad (el rango donde el oído humano
 *   distingue mejor las consonantes).
 * - +1.5dB ~8kHz: brillo/aire, sutil.
 * - loudnorm a -16 LUFS: mismo estándar de volumen que usan podcasts/
 *   streaming, para que no suene ni muy bajo ni saturado.
 *
 * Best-effort a propósito: si ffmpeg falla, se manda el audio SIN
 * ecualizar en vez de perder la nota de voz entera.
 */
const VOICE_EQ_FILTER = 'highpass=f=80,equalizer=f=200:width_type=o:width=1:g=2,equalizer=f=3000:width_type=o:width=1:g=3,equalizer=f=8000:width_type=o:width=1:g=1.5,loudnorm=I=-16:TP=-1.5:LRA=11';

function applyVoiceEqualizer(mp3Buffer) {
    return new Promise((resolve) => {
        const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
        const child = spawn(ffmpegPath, [
            '-hide_banner', '-loglevel', 'error',
            '-i', 'pipe:0',
            '-af', VOICE_EQ_FILTER,
            '-f', 'mp3', 'pipe:1',
        ]);

        const chunks = [];
        let stderr = '';
        child.stdout.on('data', (d) => chunks.push(d));
        child.stderr.on('data', (d) => (stderr += d.toString()));
        child.on('error', (err) => {
            console.warn('⚠️ [OwnerAssistant] ffmpeg no se pudo iniciar para el ecualizador (se manda sin ecualizar):', err.message);
            resolve(mp3Buffer);
        });
        child.on('close', (code) => {
            if (code !== 0 || chunks.length === 0) {
                console.warn(`⚠️ [OwnerAssistant] Ecualizador falló (code=${code}, se manda sin ecualizar): ${stderr.slice(0, 300)}`);
                return resolve(mp3Buffer);
            }
            resolve(Buffer.concat(chunks));
        });

        child.stdin.on('error', () => {}); // evita crashear si ffmpeg corta el pipe antes de tiempo
        child.stdin.write(mp3Buffer);
        child.stdin.end();
    });
}

/**
 * 7 nov 2026 (plan Wolf/Franqui, Fase 1): acciones sensibles que Wolf deja
 * en pending_approval (agendar/confirmar/cancelar un turno) necesitan que
 * el dueño responda "sí" en un mensaje SIGUIENTE para ejecutarse de verdad
 * -- este Map guarda la última aprobación pendiente por conversación
 * (tenantId:remoteJid) mientras se espera esa confirmación.
 *
 * En memoria a propósito, mismo patrón ya usado en este archivo para
 * estado efímero de corta vida (ver conversationStateService.isBotPaused
 * en whatsappSaas.js) -- no vale la pena una tabla nueva para algo que
 * expira solo en minutos (ver WOLF_APPROVAL_TTL_MS abajo) y que, por
 * workerOwnership.js, siempre lo atiende el mismo worker para un mismo
 * tenant. Si el proceso reinicia con una aprobación en vuelo, se pierde --
 * el dueño simplemente vuelve a pedir la acción.
 */
const pendingWolfApprovals = new Map();
const WOLF_APPROVAL_TTL_MS = 5 * 60 * 1000;

function pendingApprovalKey(tenantId, remoteJid) {
    return `${tenantId}:${remoteJid}`;
}

function isConfirmReply(text) {
    return /^\s*(si|sí|confirmo|dale|ok|okay|correcto|afirmativo)\s*[.!]*\s*$/i.test(String(text || ''));
}

function isCancelReply(text) {
    return /^\s*(no|cancelar|cancela|anula|anular)\s*[.!]*\s*$/i.test(String(text || ''));
}

function normalizeDigits(value) {
    return String(value || '').replace(/\D/g, '');
}

/**
 * 13 nov 2026: los celulares argentinos llevan un "9" extra en el JID real
 * de WhatsApp (549 + código de área + número) que el número "humano" que
 * la gente tipea/guarda normalmente NO tiene (54 + código de área +
 * número, sin el 9) -- confirmado en vivo: el dueño cargó "541160103049"
 * (12 dígitos, sin 9) pero el JID real que llega es "5491160103049" (13
 * dígitos, con 9). La comparación exacta de abajo nunca matcheaba, así
 * que el mensaje del propio dueño caía siempre al bot de ventas en vez de
 * a Jarbi. Se normaliza a una forma canónica SIN el 9 (si el país es
 * Argentina, prefijo 54) antes de comparar, para que cargar el número con
 * o sin el 9 dé exactamente el mismo resultado.
 */
function canonicalizePhone(digits) {
    if (digits.startsWith('549') && digits.length === 13) {
        return '54' + digits.slice(3); // 5491160103049 -> 541160103049
    }
    return digits;
}

/**
 * 14 nov 2026: el fix del "9" argentino no alcanza -- confirmado en vivo con
 * un log de debug: WhatsApp ya no manda el número de teléfono real en el
 * remoteJid para chats privados, manda un LID ("ID vinculado", ej.
 * "71743871938759@lid"), un identificador opaco sin relación numérica con
 * el teléfono real. Ninguna normalización de dígitos puede resolver esto.
 *
 * La versión de Baileys que estaba instalada (6.17.16) es en verdad una
 * numeración vieja y abandonada -- quedó fijada ahí por una rareza del
 * semver (6.17 > 6.7 en comparación numérica, aunque cronológicamente es
 * muchísimo más vieja). La rama realmente mantenida hoy es 6.7.x: subir a
 * 6.7.24 (la última estable real, no release candidate -- confirmado
 * contra el changelog y el código fuente publicado en npm) agrega
 * sock.onWhatsApp() -> [{ jid, exists, lid }], con el LID real incluido
 * directo en la respuesta (USyncLIDProtocol, Socket/chats.js). No hace
 * falta resolver nada a mano -- se compara el LID que devuelve la librería
 * contra el remoteJid que llega, directo. Cacheado por teléfono (TTL 15
 * min) para no pegarle a WhatsApp en cada mensaje.
 */
const ownerLidCache = new Map(); // phoneDigits -> { lid, resolvedAt }
const OWNER_LID_CACHE_TTL_MS = 15 * 60 * 1000;

async function resolveOwnerPhoneLid(sock, phoneDigits) {
    const cached = ownerLidCache.get(phoneDigits);
    if (cached && Date.now() - cached.resolvedAt < OWNER_LID_CACHE_TTL_MS) {
        return cached.lid;
    }
    if (!sock || typeof sock.onWhatsApp !== 'function') return null;
    try {
        const results = await sock.onWhatsApp(phoneDigits);
        let lid = results?.[0]?.lid || null;
        // Defensivo: el atributo crudo que parsea UsyncLIDProtocol podría
        // venir sin el sufijo "@lid" según cómo lo arme WhatsApp -- se
        // normaliza acá para que jidNormalizedUser() lo compare bien de
        // cualquier forma.
        if (lid && !lid.includes('@')) lid = `${lid}@lid`;
        if (lid) ownerLidCache.set(phoneDigits, { lid, resolvedAt: Date.now() });
        return lid;
    } catch (err) {
        console.warn(`⚠️ [OwnerAssistant] No se pudo resolver el LID de ${phoneDigits.substring(0, 4)}...:`, err.message);
        return null;
    }
}

/**
 * 19 oct 2026: owner_admin_phone pasa a aceptar varios números reales,
 * separados por coma (ej. "5491122334455, 5491199887766") -- el dueño
 * pidió poder sumar otro contacto además del suyo, sin agregar columna
 * ni migración nueva, reusando el mismo campo TEXT ya existente.
 */
function parseOwnerPhones(raw) {
    return String(raw || '')
        .split(',')
        .map(p => canonicalizePhone(normalizeDigits(p)))
        .filter(Boolean);
}

/**
 * ¿El remoteJid que escribe coincide con ALGUNO de los números de admin
 * cargados por el tenant? Primero intenta comparación directa de dígitos
 * (canonicalizada para el caso argentino) -- válida cuando WhatsApp todavía
 * manda un JID con el número real. Si eso no matchea (típico hoy: el JID
 * es un LID, ej. "71743871938759@lid"), resuelve el LID real de cada
 * número de admin vía sock.onWhatsApp() (Baileys 6.7.24+) y compara
 * directo -- `sock` es opcional para no romper callers viejos, pero sin
 * él este fallback no puede correr.
 */
async function isOwnerAdminMessage(tenantId, remoteJid, sock) {
    if (!tenantId || !remoteJid) return false;

    const { data: settings, error } = await db()
        .from('business_settings')
        .select('owner_admin_phone')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    if (error || !settings?.owner_admin_phone) return false;

    const ownerDigitsList = parseOwnerPhones(settings.owner_admin_phone);
    if (ownerDigitsList.length === 0) return false;

    const jidDigits = canonicalizePhone(normalizeDigits(String(remoteJid).split('@')[0]));
    if (jidDigits.length > 0 && ownerDigitsList.includes(jidDigits)) return true;

    if (!sock) return false;
    const { jidNormalizedUser } = require('@whiskeysockets/baileys');
    const normalizedRemote = jidNormalizedUser(String(remoteJid));
    for (const ownerDigits of ownerDigitsList) {
        const ownerLid = await resolveOwnerPhoneLid(sock, ownerDigits);
        if (ownerLid && jidNormalizedUser(ownerLid) === normalizedRemote) return true;
    }
    return false;
}

// Mismo criterio que isBaileysDisconnected() de followUpAgentService.js
// (no se importa desde acá para no acoplar este módulo chico a ese
// archivo grande -- es una función de una línea, duplicarla es más
// barato que el acoplamiento).
function isBaileysDisconnected(status) {
    return status === 'disconnected' || (typeof status === 'string' && status.startsWith('fatal_error'));
}

/**
 * Agregados reales del negocio -- misma clase de datos que
 * checkDailySummary() (followUpAgentService.js) arma para el email/
 * WhatsApp del resumen diario, pero consultados acá de forma
 * independiente y sin ningún efecto secundario (no manda email, no crea
 * notificación, no actualiza last_followup_summary_at) -- esto es una
 * consulta a demanda del propio dueño, no un ciclo del cron.
 */
async function getOwnerSummaryData(tenantId) {
    const [{ count: coldCount }, { count: hotCount }, { count: apptCount }, { data: baileysSessions }] = await Promise.all([
        db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('temperature', 'COLD'),
        db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('temperature', 'HOT'),
        db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('status', ['pending', 'no-show']),
        db().from('whatsapp_sessions').select('instance_id, status, company_name').eq('tenant_id', tenantId).eq('provider', 'baileys')
    ]);

    const disconnectedBots = (baileysSessions || []).filter(b => isBaileysDisconnected(b.status));

    return {
        hotCount: hotCount || 0,
        coldCount: coldCount || 0,
        apptCount: apptCount || 0,
        totalBots: (baileysSessions || []).length,
        disconnectedBots
    };
}

function formatSummaryText({ hotCount, coldCount, apptCount, totalBots, disconnectedBots }) {
    const botLine = disconnectedBots.length > 0
        ? `⚠️ ${disconnectedBots.length} de tus bot${disconnectedBots.length > 1 ? 's' : ''} de WhatsApp está${disconnectedBots.length > 1 ? 'n' : ''} desconectado${disconnectedBots.length > 1 ? 's' : ''} -- entrá al panel y reconectalo.\n\n`
        : totalBots > 0 ? '✅ Todos tus bots de WhatsApp están conectados.\n\n' : '';
    return `${botLine}📊 Tenés ${hotCount} leads calientes, ${coldCount} leads fríos, y ${apptCount} turnos pendientes/no-show.`;
}

/**
 * Keywords determinísticas -- sin IA, respuesta inmediata. Devuelve el
 * texto de respuesta si matchea, o null si el mensaje no matchea
 * ninguna keyword (y debería pasar al fallback de IA).
 */
async function tryKeywordResponse(text, tenantId) {
    const normalized = String(text || '').toLowerCase().trim();

    if (/\bresumen\b/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        return formatSummaryText(data);
    }

    if (/leads? (calientes?|frios?|fr[ií]os?)/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        return `🔥 Leads calientes: ${data.hotCount}\n❄️ Leads fríos: ${data.coldCount}`;
    }

    if (/(esta|est[aá])\s+conectado|conexion|desconectad/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        if (data.totalBots === 0) return 'No encontré ningún bot de WhatsApp (Baileys) conectado en tu cuenta.';
        if (data.disconnectedBots.length === 0) return `✅ Tu${data.totalBots > 1 ? 's' : ''} ${data.totalBots} bot${data.totalBots > 1 ? 's' : ''} de WhatsApp está${data.totalBots > 1 ? 'n' : ''} conectado${data.totalBots > 1 ? 's' : ''}.`;
        return `⚠️ ${data.disconnectedBots.map(b => b.company_name || b.instance_id).join(', ')} está${data.disconnectedBots.length > 1 ? 'n' : ''} desconectado${data.disconnectedBots.length > 1 ? 's' : ''} -- reconectalo desde el panel.`;
    }

    return null;
}

/**
 * Fallback de IA para cualquier otra pregunta -- sin function calling en
 * v1 (mismo criterio de simplicidad ya aplicado en otras partes del
 * proyecto), solo Q&A de solo lectura con los datos reales del negocio
 * como contexto. Nunca inventa números.
 */
async function answerWithAI(text, tenantId, companyName) {
    const data = await getOwnerSummaryData(tenantId);
    const systemMsg = `Sos el asistente INTERNO de "${companyName || 'este negocio'}" para SU DUEÑO -- no para sus clientes. Respondé de forma breve y directa (2-4 líneas, sin formato markdown, es un mensaje de WhatsApp), usando SOLO estos datos reales, sin inventar ningún número que no esté acá:
- Leads calientes: ${data.hotCount}
- Leads fríos: ${data.coldCount}
- Turnos pendientes/no-show: ${data.apptCount}
- Bots de WhatsApp conectados: ${data.totalBots - data.disconnectedBots.length}/${data.totalBots}
Si la pregunta no se puede responder con estos datos, decilo con honestidad en vez de inventar.`;

    const result = await callSequentialFallback(FALLBACK_CHAINS.CLAUDE_THEN_OPENAI_THEN_DEEPSEEK, systemMsg, text, { thinkingDisabled: true, maxTokens: 300 });
    if (!result) return 'No pude procesar tu consulta en este momento -- probá de nuevo en unos minutos.';
    return result.text;
}

/**
 * Si hay una aprobación de Wolf pendiente para esta conversación y el texto
 * es un sí/no claro, la resuelve y devuelve el texto de respuesta. Devuelve
 * null si no aplica (no hay pendiente, o el texto no es un sí/no) -- en ese
 * caso el mensaje sigue su curso normal (Wolf de nuevo, o el Q&A viejo).
 */
async function tryResolvePendingApproval(tenantId, remoteJid, text) {
    const key = pendingApprovalKey(tenantId, remoteJid);
    const pending = pendingWolfApprovals.get(key);
    if (!pending) return null;

    if (Date.now() > pending.expiresAt) {
        pendingWolfApprovals.delete(key);
        return null; // venció -- tratar el mensaje como uno nuevo, no como confirmación.
    }

    if (isCancelReply(text)) {
        pendingWolfApprovals.delete(key);
        return 'Listo, no hice nada -- quedó cancelado.';
    }

    if (!isConfirmReply(text)) return null;

    pendingWolfApprovals.delete(key);
    try {
        await confirmWolfApproval(tenantId, pending.approvalId, pending.token, pending.action, pending.params);
        return '✅ Listo, lo confirmé y ya se ejecutó.';
    } catch (err) {
        console.error(`⚠️ [OwnerAssistant] Error confirmando aprobación de Wolf (tenant ${String(tenantId).substring(0, 8)}...):`, err.message);
        return `No pude confirmarlo: ${err.message}`;
    }
}

/**
 * Intenta resolver el mensaje con Wolf (el orquestador que puede ejecutar
 * acciones reales -- agendar, cotizar, etc., no solo responder preguntas).
 * Devuelve el texto de respuesta, o null si Wolf no está configurado o
 * falló -- en ese caso el caller sigue con el Q&A viejo en el mismo turno.
 */
async function tryWolfTurn(tenantId, remoteJid, text, idempotencyKey) {
    if (!isWolfConfigured()) return null;
    try {
        const { reply, pendingApprovals } = await callWolfTurn(tenantId, text, idempotencyKey);
        if (Array.isArray(pendingApprovals) && pendingApprovals.length > 0) {
            // v1: una sola aprobación pendiente por conversación -- si Wolf
            // deja varias en un mismo turno (no esperado hoy, su propio
            // SYSTEM_PROMPT pide confirmación antes de seguir), se guarda
            // la última y las demás quedan sin confirmar explícitamente
            // por este canal (siguen vivas del lado de Wolf hasta expirar).
            const last = pendingApprovals[pendingApprovals.length - 1];
            pendingWolfApprovals.set(pendingApprovalKey(tenantId, remoteJid), {
                approvalId: last.approvalId,
                token: last.token,
                action: last.action,
                params: last.params,
                expiresAt: Date.now() + WOLF_APPROVAL_TTL_MS
            });
        }
        return reply;
    } catch (err) {
        console.warn(`⚠️ [OwnerAssistant] Wolf no disponible (tenant ${String(tenantId).substring(0, 8)}...), cayendo al Q&A viejo:`, err.message);
        return null;
    }
}

/**
 * 14 nov 2026: lógica de respuesta de Jarbi, separada del transporte --
 * antes vivía inline en handleOwnerAdminMessage() y solo se podía
 * disparar desde WhatsApp (atada a remoteJid/sock). Se extrae para que
 * un canal nuevo (la API de /api/jarbi/message, para la app) pueda usar
 * exactamente la misma lógica sin pasar por detección de JID/LID --
 * ese canal ya sabe que quien le escribe es el dueño por construcción
 * (línea privada, API key propia), no hace falta identificarlo de nuevo.
 * `conversationKey` reemplaza a remoteJid solo como clave para las
 * aprobaciones pendientes de Wolf (pendingWolfApprovals) -- no es un JID
 * real para este canal, cualquier string estable por conversación sirve.
 */
async function getJarbiReply(tenantId, conversationKey, text, companyName, idempotencyKey) {
    try {
        let reply = await tryResolvePendingApproval(tenantId, conversationKey, text);
        if (!reply) reply = await tryWolfTurn(tenantId, conversationKey, text, idempotencyKey || `${conversationKey}:${Date.now()}`);
        if (!reply) reply = await tryKeywordResponse(text, tenantId);
        if (!reply) reply = await answerWithAI(text, tenantId, companyName);
        return reply;
    } catch (err) {
        console.error(`⚠️ [OwnerAssistant] Error respondiendo al dueño (tenant ${String(tenantId).substring(0, 8)}...):`, err.message);
        return 'Tuve un problema procesando tu consulta -- probá de nuevo en unos minutos.';
    }
}

async function handleOwnerAdminMessage(sock, remoteJid, text, instanceId, tenantId, config, messageId) {
    const reply = await getJarbiReply(tenantId, remoteJid, text, config?.companyName, messageId || `${instanceId}:${remoteJid}:${Date.now()}`);

    try {
        await sock.sendMessage(remoteJid, { text: reply });
    } catch (err) {
        console.error(`⚠️ [OwnerAssistant] Error enviando respuesta al dueño:`, err.message);
        return; // si ni el texto salió, no tiene sentido intentar la voz
    }

    if (JARBI_VOICE_REPLIES_ENABLED) {
        let audioBuffer = await generateJarbiVoice(reply);
        if (audioBuffer) {
            audioBuffer = await applyVoiceEqualizer(audioBuffer);
            try {
                // ptt:false a propósito -- mismo criterio ya documentado en
                // BaileysAdapter.sendVoiceNote() (adapterFactory.js): evita
                // los requerimientos estrictos de FFmpeg de Baileys y
                // errores 400 del CDN con el flag de nota de voz real.
                await sock.sendMessage(remoteJid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false });
            } catch (err) {
                console.warn('⚠️ [OwnerAssistant] Error enviando la voz de Jarbi (el texto ya salió bien):', err.message);
            }
        }
    }
}

module.exports = { isOwnerAdminMessage, handleOwnerAdminMessage, getOwnerSummaryData, getJarbiReply, generateJarbiVoice, applyVoiceEqualizer, JARBI_VOICE_REPLIES_ENABLED };
