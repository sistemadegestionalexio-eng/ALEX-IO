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
const { extractInviteCode, importGroupContactsAsLeads, startGroupCsvExportJob } = require('../../services/whatsapp/whatsappGroupService');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e.message || fallback));

const LOCKED_MESSAGE = 'La participación de Alex en grupos de WhatsApp es un addon pago. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'whatsapp_groups_purchased');

// Gradual a pedido explícito del dueño (11 sep 2026) -- mismo criterio de
// las 2 mitigaciones de riesgo de esta feature: cooldown entre lecturas
// del mismo grupo + escritura en lotes (ver importGroupContactsAsLeads).
const IMPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Export a CSV (12 sep 2026, pedido explícito: separado del import de
// leads de arriba, "no mezclar con los de CRM") -- cooldown propio e
// independiente del de leads, aunque comparten el mismo consentimiento de
// fondo (contacts_import_consent_at: autorización para sacar los
// contactos de este grupo, sin importar a qué formato terminen yendo).
const CSV_EXPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function csvEscape(value) {
    const s = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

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
                memberCount: live?.participants?.length ?? null,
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
                contactsImportConsentAt: saved?.contacts_import_consent_at || null,
                contactsLastImportedAt: saved?.contacts_last_imported_at || null,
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

// POST /api/saas/whatsapp-groups/:groupJid/import-contacts
// { instanceId, groupSubject?, consent? }
//
// Importa a los miembros del grupo como leads nuevos (nunca pisa uno ya
// existente). `consent` solo hace falta la PRIMERA vez que se importa
// ese grupo -- queda persistido en whatsapp_group_settings, no hay que
// volver a tildarlo en cada corrida siguiente.
router.post('/:groupJid/import-contacts', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { groupJid } = req.params;
        const { instanceId, groupSubject, consent } = req.body || {};
        if (!instanceId || !groupJid) return res.status(400).json({ error: 'instanceId y groupJid requeridos' });
        if (!(await verifyInstanceOwnership(instanceId, req.tenant.id))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const { data: existing } = await db()
            .from('whatsapp_group_settings')
            .select('contacts_import_consent_at, contacts_last_imported_at')
            .eq('instance_id', instanceId)
            .eq('group_jid', groupJid)
            .maybeSingle();

        // Gradual, a pedido explícito del dueño: nunca repetir la lectura de
        // participantes del mismo grupo antes de que pase el cooldown, para
        // no generar actividad repetida sobre el mismo grupo en poco tiempo.
        if (existing?.contacts_last_imported_at) {
            const elapsedMs = Date.now() - new Date(existing.contacts_last_imported_at).getTime();
            if (elapsedMs < IMPORT_COOLDOWN_MS) {
                const hoursLeft = Math.ceil((IMPORT_COOLDOWN_MS - elapsedMs) / (60 * 60 * 1000));
                return res.status(429).json({
                    error: `Ya importaste este grupo hace poco -- esperá ${hoursLeft}h más antes de repetirlo (evita patrones de actividad repetitiva).`,
                    code: 'IMPORT_COOLDOWN',
                });
            }
        }

        if (!existing?.contacts_import_consent_at) {
            if (!consent) {
                return res.status(400).json({
                    error: 'Tenés que confirmar que tenés autorización para usar estos contactos como leads antes de importar.',
                    code: 'CONSENT_REQUIRED',
                });
            }
            const { error: consentErr } = await db()
                .from('whatsapp_group_settings')
                .upsert({
                    tenant_id: req.tenant.id,
                    instance_id: instanceId,
                    group_jid: groupJid,
                    ...(groupSubject ? { group_subject: groupSubject } : {}),
                    contacts_import_consent_at: new Date().toISOString(),
                }, { onConflict: 'instance_id,group_jid' });
            if (consentErr) throw consentErr;
        }

        const sock = whatsappSockets.get(instanceId);
        if (!sock) return res.status(409).json({ error: 'El bot no está conectado ahora mismo -- reconectalo e intentá de nuevo.' });

        const result = await importGroupContactsAsLeads({
            sock, instanceId, tenantId: req.tenant.id, groupJid, groupSubject,
        });

        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e, 'No se pudieron importar los contactos del grupo.') });
    }
});

// POST /api/saas/whatsapp-groups/:groupJid/csv-export/start
// { instanceId, groupSubject?, consent? }
//
// Arranca un export de los participantes del grupo a CSV -- SEPARADO del
// import de leads de arriba, no toca la tabla `leads` para nada (pedido
// explícito del dueño). La lectura de WhatsApp es una sola llamada; el
// archivo se arma de a tandas de 50 cada 10 min (ver
// whatsappGroupService.js's checkGroupCsvExportJobs), para no generar un
// pico de actividad de golpe -- se consulta el avance con
// GET .../csv-export/:jobId/status.
router.post('/:groupJid/csv-export/start', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { groupJid } = req.params;
        const { instanceId, groupSubject, consent } = req.body || {};
        if (!instanceId || !groupJid) return res.status(400).json({ error: 'instanceId y groupJid requeridos' });
        if (!(await verifyInstanceOwnership(instanceId, req.tenant.id))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const { data: existingSettings } = await db()
            .from('whatsapp_group_settings')
            .select('contacts_import_consent_at')
            .eq('instance_id', instanceId)
            .eq('group_jid', groupJid)
            .maybeSingle();

        if (!existingSettings?.contacts_import_consent_at) {
            if (!consent) {
                return res.status(400).json({
                    error: 'Tenés que confirmar que tenés autorización para extraer los contactos de este grupo antes de exportar.',
                    code: 'CONSENT_REQUIRED',
                });
            }
            const { error: consentErr } = await db()
                .from('whatsapp_group_settings')
                .upsert({
                    tenant_id: req.tenant.id,
                    instance_id: instanceId,
                    group_jid: groupJid,
                    ...(groupSubject ? { group_subject: groupSubject } : {}),
                    contacts_import_consent_at: new Date().toISOString(),
                }, { onConflict: 'instance_id,group_jid' });
            if (consentErr) throw consentErr;
        }

        // Cooldown propio (independiente del de leads): no arrancar un
        // export nuevo de este mismo grupo si ya hay uno de las últimas 24hs.
        const { data: recentJob } = await db()
            .from('whatsapp_group_csv_exports')
            .select('created_at')
            .eq('instance_id', instanceId)
            .eq('group_jid', groupJid)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (recentJob?.created_at) {
            const elapsedMs = Date.now() - new Date(recentJob.created_at).getTime();
            if (elapsedMs < CSV_EXPORT_COOLDOWN_MS) {
                const hoursLeft = Math.ceil((CSV_EXPORT_COOLDOWN_MS - elapsedMs) / (60 * 60 * 1000));
                return res.status(429).json({
                    error: `Ya exportaste este grupo hace poco -- esperá ${hoursLeft}h más antes de repetirlo (evita patrones de actividad repetitiva).`,
                    code: 'EXPORT_COOLDOWN',
                });
            }
        }

        const sock = whatsappSockets.get(instanceId);
        if (!sock) return res.status(409).json({ error: 'El bot no está conectado ahora mismo -- reconectalo e intentá de nuevo.' });

        const result = await startGroupCsvExportJob({
            sock, instanceId, tenantId: req.tenant.id, groupJid, groupSubject,
        });

        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e, 'No se pudo iniciar el export de contactos del grupo.') });
    }
});

// GET /api/saas/whatsapp-groups/csv-export/:jobId/status
router.get('/csv-export/:jobId/status', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { jobId } = req.params;
        const { data: job, error } = await db()
            .from('whatsapp_group_csv_exports')
            .select('id, tenant_id, status, total_participants, processed_count, error_message')
            .eq('id', jobId)
            .maybeSingle();
        if (error) throw error;
        if (!job || job.tenant_id !== req.tenant.id) return res.status(404).json({ error: 'Export no encontrado' });

        res.json({
            status: job.status,
            totalParticipants: job.total_participants,
            processedCount: job.processed_count,
            errorMessage: job.error_message || null,
        });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e, 'No se pudo consultar el estado del export.') });
    }
});

// GET /api/saas/whatsapp-groups/csv-export/:jobId/download
router.get('/csv-export/:jobId/download', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const { jobId } = req.params;
        const { data: job, error } = await db()
            .from('whatsapp_group_csv_exports')
            .select('id, tenant_id, group_subject, status, processed_rows')
            .eq('id', jobId)
            .maybeSingle();
        if (error) throw error;
        if (!job || job.tenant_id !== req.tenant.id) return res.status(404).json({ error: 'Export no encontrado' });
        if (job.status !== 'completed') {
            return res.status(409).json({ error: 'El export todavía no terminó de procesarse -- esperá a que el estado sea "completed".' });
        }

        const rows = Array.isArray(job.processed_rows) ? job.processed_rows : [];
        const lines = ['telefono,jid,es_admin'];
        for (const r of rows) {
            lines.push([csvEscape(r.phone || ''), csvEscape(r.jid || ''), csvEscape(r.isAdmin ? 'si' : 'no')].join(','));
        }
        const csv = lines.join('\n');
        const slug = String(job.group_subject || 'grupo').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'grupo';
        const filename = `contactos-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
    } catch (e) {
        res.status(500).json({ error: safeMsg(e, 'No se pudo descargar el CSV.') });
    }
});

module.exports = router;
