const { supabase: supabaseAnon, supabaseAdmin } = require('./supabaseClient');
const OpenAI = require('openai');
const { MODELS } = require('../config/aiModels');
const HubspotService = require('./hubspotService');

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
// 17 julio 2026: usaba el cliente anon en vez de supabaseAdmin -- funcionaba
// (RLS de `leads` resultó permisiva para anon, hallazgo aparte, ver
// CLAUDE.md) pero depender de eso es fràgil -- si esa política se
// endurece en el futuro (debería), este upsert se rompe en silencio de
// nuevo, igual que ya pasó con el bug de la restricción UNIQUE
// faltante. Mismo patrón que el resto del backend: admin con fallback.
const supabase = supabaseAdmin || supabaseAnon;

// 10 agosto 2026: el dueño reportó en producción real leads llegando por
// chats @lid (identificador interno que WhatsApp usa en vez del número
// real en ciertos chats -- multi-dispositivo/privacidad) mostrando ese ID
// disfrazado de teléfono en el CRM ("no sabemos identificarlos, eso es
// venta perdida"). Función pura y testeable por separado: si el chat es
// @lid, solo se guarda un teléfono real si el cliente lo escribió
// explícitamente en la conversación (capturado por la IA en `extraction.phone`)
// o si ya se había capturado antes -- nunca los dígitos crudos del LID,
// que no son un número marcable. Para @s.whatsapp.net (el caso normal) el
// JID YA es el número real -- sin cambios de comportamiento ahí.
//
// 30 agosto 2026: el mismo bug existía para CUALQUIER canal donde
// `remoteJid` no es un número de teléfono real -- WebChat (ID sintético
// del widget, ej. `web_chvarpxwt_1788008051xxx`), Messenger (PSID),
// Instagram (IGSID), Discord (snowflake), ManyChat (subscriber_id) -- el
// código viejo solo especializaba `@lid`, así que para cualquier otro
// formato sin `@` (todos estos) devolvía el ID crudo de la plataforma
// como si fuera un teléfono marcable. Generalizado: solo se confía en
// `remoteJid` como teléfono real si viene de un canal donde el propio
// proveedor entrega un E.164 real (WhatsApp vía Baileys, 360dialog, Meta
// Cloud API, Telnyx Voice/WhatsApp) Y el identificador es puramente
// numérico -- cualquier otro canal sigue la misma regla que ya existía
// para @lid: solo guardar el teléfono si el cliente lo escribió
// explícito en el chat, o si ya se había capturado antes.
const PHONE_BASED_PLATFORMS = new Set(['360dialog', 'meta', 'telnyx_voice', 'telnyx_whatsapp', 'ycloud', 'zernio_whatsapp']);

// Auto-etiquetado por temperatura (1 sep 2026) -- mismas palabras que
// TEMP_BADGE en CrmProTab.jsx, para que la etiqueta y el badge visual
// coincidan exactamente.
const TEMP_TAG = { HOT: '🔥 Caliente', WARM: '🟡 Tibio', COLD: '❄️ Frío' };

function resolveLeadPhone(remoteJid, extractedPhone, existingPhone, platform) {
    const jid = remoteJid || '';
    const localPart = jid.split('@')[0];
    const isLidChat = jid.endsWith('@lid');
    const isRealWhatsappJid = jid.endsWith('@s.whatsapp.net');
    const isNumericLocalPart = /^\+?\d{7,15}$/.test(localPart);

    const isRealPhoneSource = (isRealWhatsappJid && isNumericLocalPart) ||
        (!isLidChat && !jid.includes('@') && isNumericLocalPart && PHONE_BASED_PLATFORMS.has(platform));

    if (isRealPhoneSource) return localPart.replace(/\D/g, '');

    const cleanExtracted = String(extractedPhone || '').replace(/\D/g, '');
    const hasPlausibleExtracted = cleanExtracted.length >= 7 && cleanExtracted.length <= 15;
    if (hasPlausibleExtracted) return cleanExtracted;
    return existingPhone || null;
}

// 2 dic 2026: ver nota larga en processLeadAsync -- barrera determinística
// para que el nombre del NEGOCIO/BOT (ej. "Kardagar") nunca se guarde como
// si fuera el nombre del cliente, aunque la extracción por IA lo confunda.
function isBotsOwnName(candidateName, ownNames) {
    if (!candidateName || !Array.isArray(ownNames) || ownNames.length === 0) return false;
    const normalized = String(candidateName).trim().toLowerCase();
    return ownNames.some(n => String(n).trim().toLowerCase() === normalized);
}

/**
 * Analiza una conversación usando IA para extraer información de contacto e intención de compra.
 * @param {string} tenantId
 * @param {string} instanceId
 * @param {string} remoteJid
 * @param {Array} messageHistory - Ej: [{ role: 'user', content: 'hola' }, ...]
 * @param {string} [platform] - Canal de origen ('baileys'/'web'/'messenger'/'instagram'/
 *   'discord'/'manychat'/'360dialog'/'meta'/'telnyx_voice'/etc.) -- usado por
 *   resolveLeadPhone() para saber si remoteJid es un teléfono real o un ID de
 *   plataforma. Si se omite, se asume que NO es un teléfono real (fail-safe).
 */
async function processLeadAsync(tenantId, instanceId, remoteJid, messageHistory, platform) {
    if (!OPENAI_API_KEY) {
        console.warn('⚠️ [LeadProcessor] No OPENAI_API_KEY available. Skipping extraction.');
        return;
    }

    if (!supabase) {
        console.warn('⚠️ [LeadProcessor] Supabase no configurado. Skipping extraction.');
        return;
    }

    try {
        const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

        // 2 dic 2026: el dueño reportó en producción real leads guardados
        // con el nombre de su PROPIO negocio (ej. "Kardagar") en vez del
        // nombre real del cliente. Causa real: el bot se auto-presenta con
        // el nombre del negocio ("Eres Kardagar", ver alexBrain.js botName),
        // esa auto-presentación queda en el historial como turno
        // "assistant:", y gpt-4o-mini a veces la confunde con el nombre del
        // cliente cuando este nunca dijo el suyo. Se busca el nombre propio
        // del bot ANTES de la extracción para poder excluirlo explícitamente
        // del prompt (ver ownNames más abajo) y, como segunda barrera
        // determinística, descartarlo después aunque el modelo igual lo
        // devuelva (ver chequeo post-extracción).
        let ownNames = [];
        let customCriteria = null;
        try {
            const { data: botConfig } = await supabase
                .from('bot_configs')
                .select('bot_name, company_name, hot_lead_criteria')
                .eq('instance_id', instanceId)
                .maybeSingle();
            ownNames = [botConfig?.bot_name, botConfig?.company_name]
                .filter(Boolean)
                .map(n => String(n).trim())
                .filter(n => n && n.toLowerCase() !== 'alex io');
            if (botConfig && botConfig.hot_lead_criteria) {
                customCriteria = botConfig.hot_lead_criteria;
            }
        } catch (e) {
            console.warn('⚠️ [LeadProcessor] No se pudo cargar bot_configs (nombre propio / criterios):', e.message);
        }

        // Extraemos solo los últimos 10 mensajes para dar contexto al modelo
        const recentHistory = messageHistory.slice(-10).map(m => `${m.role}: ${m.content}`).join('\n');

        const ownNameWarning = ownNames.length
            ? `\nIMPORTANTE: "${ownNames.join('" / "')}" es el nombre del NEGOCIO/BOT (los turnos "assistant:" se presentan así), NUNCA es el nombre del cliente. Si el cliente (turnos "user:") nunca dijo su propio nombre, "name" debe ser "desconocido" aunque "${ownNames[0]}" aparezca en la conversación.`
            : '';

        const systemPrompt = `
Eres un asistente de ventas experto analizando conversaciones de un chat. Tu objetivo es extraer la información clave del cliente y determinar su "Temperatura de Venta".
Analiza la siguiente conversación y extrae un JSON con este formato exacto:
{
  "is_lead": boolean (true si demostró interés real en un servicio o producto, false si solo saludó o es spam),
  "name": string (el nombre del cliente -- turnos "user:" -- si lo mencionó, o "desconocido"),
  "email": string (el correo si lo mencionó, o null),
  "phone": string (el número de teléfono o WhatsApp real que el cliente haya escrito explícitamente en el chat, en cualquier formato, o null si nunca lo dio),
  "temperature": string ("HOT" si quiere comprar ya, "WARM" si tiene dudas pero está interesado, "COLD" si solo investiga o se queja),
  "summary": string (un resumen muy breve de 1 frase del interés del cliente)
}
${ownNameWarning}
Reglas: RESPONDE ÚNICAMENTE CON EL JSON VÁLIDO.
        `;

        // 14 nov 2026: gpt-3.5-turbo esta deprecado por OpenAI -- el
        // 404 "The model `gpt-3.5-turbo` has been deprecated" salia en
        // CADA conversacion, confirmado en los logs en vivo. gpt-4o-mini
        // fue el reemplazo rapido/barato estandar; 23 dic 2026, gpt-4o-mini
        // se retira 14/01/2027 -> MODELS.OPENAI_CHAT ahora es gpt-6-luna
        // (ver config/aiModels.js, OPENAI_CHAT). Chat Completions ->
        // Responses API (openai.chat.completions.create -> openai.responses.create).
        const response = await openai.responses.create({
            model: MODELS.OPENAI_CHAT, // Rápido y barato para extracción
            input: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `Conversación:\n${recentHistory}` }
            ],
            text: { format: { type: "json_object" } },
            temperature: 0.1
        });

        const extraction = JSON.parse(response.output_text);
        console.log(`🤖 [LeadProcessor] Extracción IA para ${remoteJid}:`, JSON.stringify(extraction));

        // Segunda barrera (determinística, no depende de que el modelo haya
        // obedecido ownNameWarning): si lo único que "extrajo" como nombre
        // del cliente es literalmente el nombre del propio negocio/bot, se
        // descarta -- nunca se guarda el negocio como si fuera el cliente.
        if (isBotsOwnName(extraction.name, ownNames)) {
            console.warn(`⚠️ [LeadProcessor] Extracción devolvió el nombre propio del bot ("${extraction.name}") como nombre del cliente -- descartado.`);
            extraction.name = 'desconocido';
        }

        // Calcular Lead Score usando scoringService (señales de urgencia, dolor, intención)
        const { scoreLead } = (() => { try { return require('./scoringService'); } catch(e) { return { scoreLead: () => ({ score: 0, grade: 'F', signals: [] }) }; } })();
        const scoreResult = scoreLead(messageHistory, extraction.temperature, customCriteria);
        const score = scoreResult.score;
        console.log(`🏆 [LeadProcessor] Score: ${score}/100 (${scoreResult.grade}) Señales: ${scoreResult.signals.join(', ')}`);

        const temp = extraction.temperature || 'COLD';

        // Rediseño Kanban del CRM (ver plan, migración 35): auto-mover el
        // lead de columna según lo que calculó la IA -- solo mientras
        // sigue en "Bandeja de entrada"/"Contactados" (new/qualified) y
        // nadie lo movió a mano todavía (stage_manually_set). Un HOT pasa
        // directo a "Calientes" (engaged); un COLD pasa a "Fríos" (lost).
        // Un lead ya movido a mano, ya en "Calientes"/"Fríos"/"Agendó
        // llamada", nunca se toca acá.
        //
        // 9 agosto 2026: se sacó el requisito de messageHistory.length >= 4
        // para COLD -- el dueño reportó en producción real leads con
        // temperature=COLD confirmado que quedaban "atrapados" en Bandeja/
        // Contactados sin moverse nunca a Fríos, porque nunca alcanzaban 4
        // mensajes. La intención original (no marcar "Frío" a un simple
        // "hola") ya la resuelve `extraction.temperature`, que la propia IA
        // calcula leyendo la conversación entera, no un conteo de mensajes
        // -- el gate extra solo generaba la inconsistencia real que
        // reportó el dueño (badge dice "Frío" pero la columna no).
        let autoStage;
        let existingPhone = null;
        let mergedTags;
        try {
            const { data: existingLead } = await supabase
                .from('leads')
                .select('stage, stage_manually_set, phone, tags')
                .eq('tenant_id', tenantId)
                .eq('remote_jid', remoteJid)
                .maybeSingle();
            existingPhone = existingLead?.phone || null;
            const currentStage = existingLead?.stage || 'new';
            const manuallySet = !!existingLead?.stage_manually_set;
            if (!manuallySet && (currentStage === 'new' || currentStage === 'qualified')) {
                if (temp === 'HOT') {
                    autoStage = 'engaged';
                } else if (temp === 'COLD') {
                    autoStage = 'lost';
                }
            }

            // Auto-etiquetado por temperatura (1 sep 2026, pedido explícito
            // del dueño: "cada vez que me entre un lead calificarlo con
            // etiquetas") -- reusa la temperatura que extractLeadInfo() ya
            // calcula, mismas palabras que TEMP_BADGE en CrmProTab.jsx.
            // Reemplaza cualquier tag de temperatura VIEJO por el actual
            // (si pasó de frío a caliente, no debe quedar con los dos),
            // preservando intactos los tags manuales/de otro tipo.
            const existingTags = Array.isArray(existingLead?.tags) ? existingLead.tags : [];
            mergedTags = [...existingTags.filter(t => !Object.values(TEMP_TAG).includes(t)), TEMP_TAG[temp]];
        } catch (stageErr) {
            console.warn('⚠️ [LeadProcessor] No se pudo calcular el auto-stage/auto-tag:', stageErr.message);
        }

        // 1. Guardar en Supabase
        const { error } = await supabase.from('leads').upsert({
            tenant_id:   tenantId,
            instance_id: instanceId,
            remote_jid:  remoteJid,
            is_lead:     extraction.is_lead || false,
            name:        extraction.name    || 'desconocido',
            email:       extraction.email   || null,
            phone:       resolveLeadPhone(remoteJid, extraction.phone, existingPhone, platform),
            temperature: temp,
            score,
            score_grade:   scoreResult.grade,
            score_signals: scoreResult.signals,
            summary:     extraction.summary || 'Sin interés claro detectado.',
            ...(autoStage ? { stage: autoStage } : {}),
            ...(mergedTags ? { tags: mergedTags } : {}),
            updated_at:  new Date().toISOString(),
            // 2 agosto 2026: nunca se escribía -- checkLeadEngagement()
            // (followUpAgentService.js) requiere este campo no-nulo para
            // encontrar candidatos, así que el agente de seguimiento nunca
            // pudo detectar un lead frío/caliente/tibio en NINGÚN tenant.
            // También rompía el chequeo de ventana de 24hs de sendFollowUp()
            // para 360dialog/Meta Cloud (siempre asumía "afuera"). Ver
            // CLAUDE.md sección 91/92.
            last_message_at: new Date().toISOString()
        }, { onConflict: 'tenant_id,remote_jid' });

        if (error) {
            console.error('❌ [LeadProcessor] Supabase Error:', error.message);
        } else {
            console.log(`🔥 [LeadProcessor] Lead analizado [Score: ${score}]: ${remoteJid}`);
            // Iniciar verificación asíncrona de alertas de Lead Caliente (Paso 8)
            try {
                const { handleHotLeadCheck } = require('./hotLeadAlertService');
                handleHotLeadCheck(tenantId, instanceId, remoteJid, score).catch(alertErr => {
                    console.error('❌ [LeadProcessor] Error al disparar verificación de Lead Caliente:', alertErr.message);
                });
            } catch (alertLoadErr) {
                console.error('❌ [LeadProcessor] No se pudo cargar hotLeadAlertService:', alertLoadErr.message);
            }
        }

        // 2. Sincronizar con HubSpot si el bot tiene token configurado
        try {
            const { decrypt } = require('../utils/encryptionHelper');
            const sessionsTable = process.env.SUPABASE_SESSIONS_TABLE || 'whatsapp_sessions';

            // Obtener configuración de la instancia (token de HubSpot encriptado)
            const { data: session } = await supabase
                .from(sessionsTable)
                .select('credentials_encrypted')
                .eq('instance_id', instanceId)
                .single();

            let hubspotToken = null;
            let ghlToken = null;
            let ghlCredentialsV2 = null;
            if (session && session.credentials_encrypted) {
                try {
                    const decrypted = JSON.parse(decrypt(session.credentials_encrypted));
                    hubspotToken = decrypted.hubspotAccessToken;
                    if (decrypted.ghlAccessToken) {
                        ghlCredentialsV2 = decrypted; // API v2 (OAuth) — priorizada sobre v1
                    } else {
                        ghlToken = decrypted.ghlApiKey; // API v1 (key estática) — tenants ya conectados, sin tocar
                    }
                } catch (e) {
                    console.error('❌ [LeadProcessor] Decryption Error:', e.message);
                }
            }

            const phone = (remoteJid || '').split('@')[0];
            const enrichedLead = {
                ...extraction,
                score,
                summary: `[SCORE: ${score} | GRADE: ${scoreResult.grade}] - ${extraction.summary}`
            };

            // HubSpot sync
            if (hubspotToken) {
                try {
                    console.log(`📡 [HubSpot] Iniciando sincronización para ${phone}...`);
                    const res = await HubspotService.syncContact(phone, enrichedLead, hubspotToken);
                    if (res) console.log(`✅ [HubSpot] Sincronización exitosa para ${phone} (Score: ${score})`);
                    else console.warn(`⚠️ [HubSpot] Sincronización falló (token inválido o error en API)`);
                } catch (hubErr) {
                    console.warn('⚠️ [HubSpot] Sync Error:', hubErr.message);
                }
            }

            // GoHighLevel sync — API v2 (OAuth) si el bot ya migró, si no API v1 (key estática)
            if (ghlCredentialsV2) {
                try {
                    const GoHighLevelServiceV2 = require('./goHighLevelServiceV2');
                    const result = await GoHighLevelServiceV2.syncContact(phone, enrichedLead, ghlCredentialsV2);
                    if (result) {
                        console.log(`✅ [GHL v2] Sincronización exitosa para ${phone}`);
                        // Si refreshAccessTokenIfNeeded rotó el token, re-persistir el blob completo
                        if (result.credentials?.ghlAccessToken !== ghlCredentialsV2.ghlAccessToken) {
                            const merged = { ...JSON.parse(decrypt(session.credentials_encrypted)), ...result.credentials };
                            const { encrypt } = require('../utils/encryptionHelper');
                            await supabase.from(sessionsTable)
                                .update({ credentials_encrypted: encrypt(JSON.stringify(merged)) })
                                .eq('instance_id', instanceId);
                            console.log(`🔄 [GHL v2] Token refrescado y re-persistido para ${instanceId}`);
                        }
                    } else {
                        console.warn(`⚠️ [GHL v2] Sincronización falló (token inválido o error en API)`);
                    }
                } catch (ghlErr) {
                    console.warn('⚠️ [GHL v2] Sync Error:', ghlErr.message);
                }
            } else if (ghlToken) {
                try {
                    const GoHighLevelService = require('./goHighLevelService');
                    await GoHighLevelService.syncContact(phone, enrichedLead, ghlToken);
                    console.log(`✅ [GHL v1] Sincronización exitosa para ${phone}`);
                } catch (ghlErr) {
                    console.warn('⚠️ [GHL v1] Sync Error:', ghlErr.message);
                }
            }

        } catch (syncErr) {
            console.error('❌ [LeadProcessor] Sincronización general error:', syncErr.message);
        }
    } catch (e) {
        console.error('❌ [LeadProcessor] Error en análisis:', e.message);
    }
}

module.exports = { processLeadAsync, resolveLeadPhone, isBotsOwnName };
