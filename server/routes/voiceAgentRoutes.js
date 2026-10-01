/**
 * server/routes/voiceAgentRoutes.js
 *
 * Fase 2 ("Multi-tenant y activación") del plan de voz en tiempo real
 * (informe "ALEX IO Voz en Vivo", CLAUDE.md sección 108) -- addon pago,
 * mismo criterio exacto que el Agente de Seguimiento y Campañas
 * (routes/followupDashboard.js): Enterprise lo tiene incluido, el resto
 * necesita el flag `voice_agent_purchased` prendido a mano por el
 * SuperAdmin (POST /api/superadmin/set-addon) hasta que exista billing de
 * addons automatizado.
 *
 * A diferencia de esos dos addons (que son comportamiento sobre un bot de
 * WhatsApp ya existente), activar este SÍ tiene un efecto de negocio real
 * e irreversible en el momento: compra un número de teléfono real vía la
 * API de Telnyx (telnyxVoiceProvisioning.js) -- de ahí que además de
 * `hasAddon()` se exija `requireTenantOwner` (nunca un miembro de equipo
 * invitado, mismo criterio que Facturación).
 */

const express = require('express');
const router = express.Router();
const { requireTenantOwner } = require('../middleware/auth');
const { hasAddon } = require('../services/addonAccess');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { encrypt } = require('../utils/encryptionHelper');
const { provisionVoiceNumberForTenant } = require('../services/telnyxVoiceProvisioning');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e.message || fallback));

const LOCKED_MESSAGE = 'El Agente de Voz es un addon pago. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'voice_agent_purchased');

// Mismo patrón que channelCredentialsInstanceId (routes/saas.js) -- un
// instance_id determinístico por tenant, para que reactivar nunca cree una
// fila duplicada.
const voiceInstanceId = (tenantId) => `telnyx_voice_${tenantId.substring(0, 8)}`;

async function getVoiceSession(tenantId) {
    const { data, error } = await db()
        .from('whatsapp_sessions')
        .select('instance_id, external_mapping_key, status, value, updated_at')
        .eq('tenant_id', tenantId)
        .eq('provider', 'telnyx_voice')
        .maybeSingle();
    if (error) throw error;
    return data;
}

// `value` guarda config NO sensible de la sesión de voz (nunca secretos --
// esos van a `credentials_encrypted`, mismo criterio que el resto de
// /channel-credentials en routes/saas.js). Parseo defensivo: filas viejas
// o corruptas no deben tirar la respuesta entera.
function parseVoiceValue(raw) {
    if (!raw) return {};
    try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
        return {};
    }
}

// GET /api/saas/voice-agent/status
router.get('/status', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const purchased = await hasPurchasedAddon(req);
        const session = await getVoiceSession(tenantId);
        const value = parseVoiceValue(session?.value);

        res.json({
            purchased,
            provisioned: !!session,
            active: session?.status === 'active',
            phoneNumber: session?.external_mapping_key || null,
            voice: value.voice || null,
            language: value.language || null,
            mode: value.mode || 'generic'
        });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/voice-agent/activate
router.post('/activate', requireTenantOwner, async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const existing = await getVoiceSession(tenantId);

        // Ya tiene un número real comprado -- reactivar en vez de comprar
        // otro (evita un segundo cargo real por un tenant que ya pagó por
        // uno, ej. después de haberlo desactivado).
        if (existing) {
            if (existing.status !== 'active') {
                const { error } = await db()
                    .from('whatsapp_sessions')
                    .update({ status: 'active', updated_at: new Date().toISOString() })
                    .eq('instance_id', existing.instance_id);
                if (error) throw error;
            }
            return res.json({ success: true, phoneNumber: existing.external_mapping_key, reactivated: existing.status !== 'active' });
        }

        const { phoneNumber, phoneNumberId, connectionId } = await provisionVoiceNumberForTenant({
            countryCode: req.body?.countryCode || 'US'
        });

        const instanceId = voiceInstanceId(tenantId);
        const { data: owner } = await db()
            .from('users')
            .select('company_name, full_name')
            .eq('id', tenantId)
            .maybeSingle();

        const { error } = await db()
            .from('whatsapp_sessions')
            .upsert({
                instance_id: instanceId,
                session_id: instanceId,
                key_type: 'metadata',
                key_id: 'status',
                value: JSON.stringify({ phoneNumberId, voice: req.body?.voice || null, language: req.body?.language || null }),
                credentials_encrypted: encrypt(JSON.stringify({ phoneNumberId, connectionId })),
                external_mapping_key: phoneNumber,
                tenant_id: tenantId,
                provider: 'telnyx_voice',
                status: 'active',
                company_name: owner?.company_name || owner?.full_name || 'ALEX IO',
                updated_at: new Date().toISOString()
            }, { onConflict: 'instance_id' });

        if (error) throw error;

        console.log(`[VoiceAgent] ✅ Número real aprovisionado para tenant ${tenantId.substring(0, 8)}...: ${phoneNumber}`);
        res.json({ success: true, phoneNumber, reactivated: false });
    } catch (e) {
        console.error('[VoiceAgent] Error en /activate:', e.message);
        res.status(500).json({ error: safeMsg(e, 'No se pudo activar el Agente de Voz. Intentá de nuevo en unos minutos.') });
    }
});

const VALID_MODES = ['generic', 'tech_support'];

// POST /api/saas/voice-agent/settings  { voice?: string, language?: string, mode?: 'generic'|'tech_support' }
//
// Fase 3 (CLAUDE.md sección 111): voz/idioma por tenant, sin re-provisionar
// ni pegarle a la API de Telnyx -- solo actualiza el `value` no sensible de
// la sesión ya asignada. `routes/telnyxVoiceRelay.js` lee esto en el
// próximo `/incoming` real. No se valida el nombre de la voz contra una
// lista propia -- Telnyx es la fuente de verdad de qué voces existen
// (developers.telnyx.com), inventar una lista acá arriesga bloquear
// nombres válidos que no se conocían de antemano.
//
// `mode` (ver plan en elegant-pondering-babbage.md): branch real de "a qué
// cerebro le pego" dentro de telnyxConversationRelayService.js -- en
// 'tech_support' el agente responde con tools de function-calling y la
// base de conocimiento del tenant (RAG) en vez del cerebro genérico.
router.post('/settings', requireTenantOwner, async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const existing = await getVoiceSession(tenantId);
        if (!existing) {
            return res.status(404).json({ error: 'Todavía no activaste el Agente de Voz.' });
        }

        if (req.body?.mode !== undefined && !VALID_MODES.includes(req.body.mode)) {
            return res.status(400).json({ error: `mode inválido -- valores permitidos: ${VALID_MODES.join(', ')}` });
        }

        const current = parseVoiceValue(existing.value);
        const voice = req.body?.voice !== undefined ? (String(req.body.voice).trim() || null) : current.voice;
        const language = req.body?.language !== undefined ? (String(req.body.language).trim() || null) : current.language;
        const mode = req.body?.mode !== undefined ? req.body.mode : (current.mode || 'generic');
        const nextValue = { ...current, voice, language, mode };

        const { error } = await db()
            .from('whatsapp_sessions')
            .update({ value: JSON.stringify(nextValue), updated_at: new Date().toISOString() })
            .eq('instance_id', existing.instance_id);
        if (error) throw error;

        res.json({ success: true, voice, language, mode });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/voice-agent/deactivate
//
// Pausa suave -- deja el número asignado (ya se pagó por él, liberarlo de
// verdad requeriría un flujo de cancelación aparte con Telnyx, fuera de
// alcance de esta fase). El webhook de /incoming solo enruta llamadas a
// sesiones con status='active', así que desactivar detiene el enrutamiento
// real sin perder el número para una futura reactivación.
router.post('/deactivate', requireTenantOwner, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const existing = await getVoiceSession(tenantId);
        if (!existing) {
            return res.status(404).json({ error: 'Todavía no activaste el Agente de Voz.' });
        }

        const { error } = await db()
            .from('whatsapp_sessions')
            .update({ status: 'disconnected', updated_at: new Date().toISOString() })
            .eq('instance_id', existing.instance_id);
        if (error) throw error;

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

module.exports = router;
