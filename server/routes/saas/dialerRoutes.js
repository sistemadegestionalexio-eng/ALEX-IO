/**
 * server/routes/saas/dialerRoutes.js
 *
 * Fase G del dialer saliente de IA -- addon pago, mismo patrón exacto que
 * el Agente de Voz/Seguimiento/Campañas: Enterprise lo tiene incluido, el
 * resto necesita `outbound_dialer_purchased` prendido a mano por el
 * SuperAdmin (POST /api/superadmin/set-addon).
 *
 * `requireTenantOwner` en las rutas que lanzan campañas reales (efecto de
 * negocio real e irreversible -- llamadas telefónicas de verdad, con
 * costo real de Telnyx) -- mismo criterio ya usado en voiceAgentRoutes.js
 * para activar el número.
 */
const express = require('express');
const router = express.Router();
const { requireTenantOwner } = require('../../middleware/auth');
const { hasAddon } = require('../../services/addonAccess');
const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const { enqueueCall } = require('../../services/dialerQueueService');
const { schedulePaymentReminders } = require('../../services/paymentReminderService');
const { verifyInstanceOwnership } = require('../../services/whatsapp/instanceOwnership');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e.message || fallback));

const LOCKED_MESSAGE = 'El Dialer Saliente es un addon de plan superior. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'outbound_dialer_purchased');

function normalizePhone(raw) {
    return String(raw || '').replace(/\D/g, '');
}

// GET /api/saas/dialer/status
router.get('/status', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const purchased = await hasPurchasedAddon(req);

        const { data } = await db()
            .from('business_settings')
            .select('dialer_sales_prompt, dialer_collections_prompt, dialer_transfer_phone_number')
            .eq('tenant_id', tenantId)
            .maybeSingle();

        const { data: voiceSession } = await db()
            .from('whatsapp_sessions')
            .select('external_mapping_key')
            .eq('tenant_id', tenantId)
            .eq('provider', 'telnyx_voice')
            .eq('status', 'active')
            .maybeSingle();

        res.json({
            purchased,
            hasVoiceNumber: !!voiceSession?.external_mapping_key,
            phoneNumber: voiceSession?.external_mapping_key || null,
            salesPrompt: data?.dialer_sales_prompt || '',
            collectionsPrompt: data?.dialer_collections_prompt || '',
            transferPhoneNumber: data?.dialer_transfer_phone_number || ''
        });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/dialer/settings { salesPrompt?, collectionsPrompt?, transferPhoneNumber? }
router.post('/settings', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const update = { tenant_id: tenantId };

        if (req.body?.salesPrompt !== undefined) {
            update.dialer_sales_prompt = String(req.body.salesPrompt || '').slice(0, 4000) || null;
        }
        if (req.body?.collectionsPrompt !== undefined) {
            update.dialer_collections_prompt = String(req.body.collectionsPrompt || '').slice(0, 4000) || null;
        }
        if (req.body?.transferPhoneNumber !== undefined) {
            const digits = normalizePhone(req.body.transferPhoneNumber);
            if (digits && (digits.length < 7 || digits.length > 15)) {
                return res.status(400).json({ error: 'Número de transferencia inválido -- debe tener entre 7 y 15 dígitos.' });
            }
            update.dialer_transfer_phone_number = digits || null;
        }

        const { error } = await db().from('business_settings').upsert(update, { onConflict: 'tenant_id' });
        if (error) throw error;
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/dialer/campaigns/sales
// { campaignId, rows: [{phone, name, consentSource}] }
router.post('/campaigns/sales', requireTenantOwner, async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const { campaignId, rows } = req.body || {};
        if (!campaignId || !Array.isArray(rows) || rows.length === 0) {
            return res.status(400).json({ error: 'campaignId y rows (array) son requeridos' });
        }

        let enqueued = 0;
        const errors = [];

        for (const row of rows) {
            const phone = normalizePhone(row.phone);
            if (!phone || !row.consentSource) {
                errors.push({ row, reason: 'missing_phone_or_consent' });
                continue;
            }

            // Consentimiento real -- se registra ANTES de encolar la llamada,
            // nunca se llama sin este registro. Reusa/actualiza el lead si
            // ya existe (mismo remote_jid), lo crea si no.
            //
            // SECURITY FIX (auditoría 43277ea, bug #3): 'outbound_dialer' es
            // un instance_id constante, COMPARTIDO por todos los tenants.
            // Con onConflict:'instance_id,remote_jid' (UNIQUE real en
            // producción, sql/08), si el tenant A carga el mismo teléfono
            // que el tenant B, este upsert pisaba el lead de B y le cambiaba
            // el tenant_id a A. Se usa 'tenant_id,remote_jid' en su lugar --
            // la restricción leads_tenant_id_remote_jid_key ya existe en
            // producción (sql/21_FIX_LEADS_UPSERT_MISSING_CONSTRAINT.sql) y
            // es el mismo onConflict que ya usa leadProcessor.js para el
            // resto de los canales. Nada más lee leads por
            // instance_id='outbound_dialer' (confirmado con grep en
            // dialerAgentService.js/dialerConversationRelayService.js --
            // referencian el lead por leadId/remote_jid, no por ese valor).
            // 18 nov 2026 (A18, tanda 2): este upsert nunca chequeaba
            // `error` -- el comentario de arriba dice "nunca se llama sin
            // este registro [de consentimiento]", pero si el upsert
            // fallaba en silencio, el código seguía igual y llamaba a
            // enqueueCall() sin haber registrado consentimiento real.
            // Ahora, si falla, se salta la fila (mismo patrón que
            // /campaigns/collections, la otra ruta de este archivo).
            const remoteJid = `${phone}@dialer`;
            const { data: leadRow, error: leadUpsertErr } = await db()
                .from('leads')
                .upsert({
                    tenant_id: tenantId,
                    instance_id: 'outbound_dialer',
                    remote_jid: remoteJid,
                    phone,
                    name: row.name || null,
                    call_consent_at: new Date().toISOString(),
                    consent_source: String(row.consentSource).slice(0, 200)
                }, { onConflict: 'tenant_id,remote_jid' })
                .select('id')
                .single();

            if (leadUpsertErr) {
                console.error(`❌ [DialerRoutes] No se pudo registrar el consentimiento/lead para ${phone}:`, {
                    message: leadUpsertErr.message, code: leadUpsertErr.code, details: leadUpsertErr.details, hint: leadUpsertErr.hint
                });
                errors.push({ row, reason: 'consent_record_failed' });
                continue;
            }

            const result = await enqueueCall({
                tenantId, campaignId, scriptType: 'sales', toPhone: phone, leadId: leadRow?.id || null
            });
            if (result.enqueued) enqueued++;
            else errors.push({ row, reason: result.reason });
        }

        res.json({ success: true, enqueued, total: rows.length, errors });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/dialer/campaigns/collections
// { campaignId, rows: [{debtorName, phone, amountDue, dueDate}] }
router.post('/campaigns/collections', requireTenantOwner, async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const { campaignId, rows } = req.body || {};
        if (!campaignId || !Array.isArray(rows) || rows.length === 0) {
            return res.status(400).json({ error: 'campaignId y rows (array) son requeridos' });
        }

        let enqueued = 0;
        const errors = [];

        for (const row of rows) {
            const phone = normalizePhone(row.phone);
            const amount = Number(row.amountDue);
            if (!phone || !Number.isFinite(amount) || amount <= 0) {
                errors.push({ row, reason: 'missing_phone_or_invalid_amount' });
                continue;
            }

            // SECURITY FIX (auditoría 43277ea, bug #2): row.instanceId venía
            // del body sin verificar que perteneciera a este tenant --
            // paymentReminderService.js's processDuePaymentReminders() lo usa
            // con getAdapterByInstanceId() (adapterFactory.js, que no chequea
            // tenant) para mandar el recordatorio, permitiendo enviar
            // WhatsApps desde el bot de otro negocio. Mismo patrón que
            // verifyInstanceOwnership() ya usa el resto del proyecto
            // (knowledgeRoutes.js/analyticsRoutes.js).
            if (row.instanceId) {
                const owns = await verifyInstanceOwnership(row.instanceId, tenantId);
                if (!owns) {
                    errors.push({ row, reason: 'instance_not_owned' });
                    continue;
                }
            }

            const { data: account, error } = await db()
                .from('collections_accounts')
                .insert({
                    tenant_id: tenantId,
                    debtor_name: row.debtorName || null,
                    phone,
                    amount_due: amount,
                    due_date: row.dueDate || null,
                    instance_id: row.instanceId || null,
                    status: 'pending'
                })
                .select('id')
                .single();

            if (error || !account) {
                errors.push({ row, reason: error?.message || 'insert_failed' });
                continue;
            }

            const result = await enqueueCall({
                tenantId, campaignId, scriptType: 'collections', toPhone: phone, collectionsAccountId: account.id
            });
            if (result.enqueued) enqueued++;
            else errors.push({ row, reason: result.reason });

            // Recordatorios de texto por WhatsApp, además de la llamada del
            // dialer -- best-effort, nunca bloquea la respuesta del import.
            if (row.dueDate) {
                schedulePaymentReminders(tenantId, account.id, row.dueDate).catch((e) =>
                    console.warn('[DialerRoutes] No se pudieron agendar recordatorios de pago:', e.message)
                );
            }
        }

        res.json({ success: true, enqueued, total: rows.length, errors });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// GET /api/saas/dialer/calls?campaignId=...
router.get('/calls', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        let query = db()
            .from('dialer_call_log')
            .select('id, campaign_id, script_type, phone, status, outcome, transferred_to_human, created_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false })
            .limit(200);

        if (req.query.campaignId) query = query.eq('campaign_id', req.query.campaignId);

        const { data, error } = await query;
        if (error) throw error;
        res.json({ calls: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

module.exports = router;
