/**
 * server/routes/saas/whatsappGroupRoutes.js
 *
 * El bot de WhatsApp (Baileys) participando en grupos -- ver CLAUDE.md
 * sección 125 y whatsappGroupService.js. Addon pago, mismo criterio
 * exacto que Seguimiento/Campañas/Voz (services/addonAccess.js):
 * Enterprise lo tiene incluido, el resto necesita el flag
 * `whatsapp_groups_purchased` prendido a mano por el SuperAdmin
 * (POST /api/superadmin/set-addon) hasta que exista billing de addons
 * automatizado.
 *
 * Solo aplica a bots Baileys -- Meta Cloud/360dialog/etc. no exponen
 * gestión de grupos como Baileys.
 */

const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../../services/supabaseClient');
const { hasAddon } = require('../../services/addonAccess');
const { verifyInstanceOwnership } = require('../../services/whatsapp/instanceOwnership');
const { whatsappSockets } = require('../../services/whatsapp/whatsappRuntimeState');
const { extractInviteCode } = require('../../services/whatsapp/whatsappGroupService');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e.message || fallback));

const LOCKED_MESSAGE = 'La participación de Alex en grupos de WhatsApp es un addon pago. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'whatsapp_groups_purchased');

const DEFAULT_SETTINGS = {
    enabled: false,
    mention_qa_enabled: true,
    content_posting_enabled: false,
    content_post_cooldown_hours: 24,
    safety_net_enabled: true,
    banned_words: [],
};

// GET /api/saas/whatsapp-groups?instanceId=X
router.get('/', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { instanceId } = req.query;
        if (!instanceId) return res.status(400).json({ error: 'instanceId requerido' });
        if (!(await verifyInstanceOwnership(instanceId, req.tenant.id))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        // Config ya guardada para este bot, sin importar si el grupo sigue
        // vivo/conectado ahora mismo.
        const { data: savedRows, error: savedErr } = await db()
            .from('whatsapp_group_settings')
            .select('*')
            .eq('instance_id', instanceId);
        if (savedErr) throw savedErr;
        const savedByJid = new Map((savedRows || []).map(r => [r.group_jid, r]));

        // Grupos reales del bot AHORA (si está conectado) -- Baileys es la
        // única fuente real de "en qué grupos estoy", no hay tabla propia.
        let liveGroups = {};
        const sock = whatsappSockets.get(instanceId);
        if (sock) {
            try {
                liveGroups = await sock.groupFetchAllParticipating();
            } catch (e) {
                console.warn(`[WhatsAppGroups] No se pudo listar grupos en vivo de ${instanceId}:`, e.message);
            }
        }

        const jids = new Set([...Object.keys(liveGroups), ...savedByJid.keys()]);
        const groups = Array.from(jids).map(jid => {
            const live = liveGroups[jid];
            const saved = savedByJid.get(jid);
            return {
                jid,
                subject: live?.subject || saved?.group_subject || jid,
                connected: !!live,
                settings: {
                    ...DEFAULT_SETTINGS,
                    ...(saved ? {
                        enabled: saved.enabled,
                        mention_qa_enabled: saved.mention_qa_enabled,
                        content_posting_enabled: saved.content_posting_enabled,
                        content_post_cooldown_hours: saved.content_post_cooldown_hours,
                        safety_net_enabled: saved.safety_net_enabled,
                        banned_words: saved.banned_words || [],
                    } : {}),
                },
            };
        });

        res.json({ botOnline: !!sock, groups });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/whatsapp-groups/:groupJid/settings
router.post('/:groupJid/settings', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { groupJid } = req.params;
        const { instanceId, groupSubject, ...rest } = req.body || {};
        if (!instanceId || !groupJid) return res.status(400).json({ error: 'instanceId y groupJid requeridos' });
        if (!(await verifyInstanceOwnership(instanceId, req.tenant.id))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const payload = { tenant_id: req.tenant.id, instance_id: instanceId, group_jid: groupJid, updated_at: new Date().toISOString() };
        if (groupSubject !== undefined) payload.group_subject = groupSubject;
        if (rest.enabled !== undefined) payload.enabled = !!rest.enabled;
        if (rest.mention_qa_enabled !== undefined) payload.mention_qa_enabled = !!rest.mention_qa_enabled;
        if (rest.content_posting_enabled !== undefined) payload.content_posting_enabled = !!rest.content_posting_enabled;
        if (rest.content_post_cooldown_hours !== undefined) {
            const hours = Number(rest.content_post_cooldown_hours);
            if (!Number.isFinite(hours) || hours < 1) return res.status(400).json({ error: 'content_post_cooldown_hours debe ser un número >= 1' });
            payload.content_post_cooldown_hours = Math.round(hours);
        }
        if (rest.safety_net_enabled !== undefined) payload.safety_net_enabled = !!rest.safety_net_enabled;
        if (rest.banned_words !== undefined) {
            payload.banned_words = Array.isArray(rest.banned_words)
                ? rest.banned_words.map(w => String(w).trim()).filter(Boolean)
                : [];
        }

        const { error } = await db()
            .from('whatsapp_group_settings')
            .upsert(payload, { onConflict: 'instance_id,group_jid' });
        if (error) throw error;

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/whatsapp-groups/join  { instanceId, inviteLink }
router.post('/join', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { instanceId, inviteLink } = req.body || {};
        if (!instanceId || !inviteLink) return res.status(400).json({ error: 'instanceId e inviteLink requeridos' });
        if (!(await verifyInstanceOwnership(instanceId, req.tenant.id))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const code = extractInviteCode(inviteLink);
        if (!code) return res.status(400).json({ error: 'No se pudo leer el código del link -- confirmá que sea un link real de invitación (chat.whatsapp.com/...)' });

        const sock = whatsappSockets.get(instanceId);
        if (!sock) return res.status(409).json({ error: 'El bot no está conectado ahora mismo -- reconectalo e intentá de nuevo.' });

        const groupJid = await sock.groupAcceptInvite(code);
        if (!groupJid) return res.status(502).json({ error: 'WhatsApp no confirmó la unión al grupo -- el link puede haber vencido o ya no ser válido.' });

        res.json({ success: true, groupJid });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e, 'No se pudo unir al grupo. Verificá el link e intentá de nuevo.') });
    }
});

module.exports = router;
