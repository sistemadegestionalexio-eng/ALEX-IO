/**
 * server/routes/telnyxSmsRoutes.js
 *
 * Activación real de Telnyx SMS/WhatsApp -- addon pago (21 agosto 2026),
 * mismo criterio exacto que el Agente de Voz (voiceAgentRoutes.js): la
 * activación de 1 click original (routes/saas.js) solo marcaba un flag sin
 * comprar nada real -- esto reemplaza esa ruta para el canal 'telnyx' con
 * una compra real de número vía la API de Telnyx
 * (telnyxSmsProvisioning.js).
 *
 * Igual que Voz: activar SÍ tiene un efecto de negocio real e irreversible
 * en el momento (compra un número real), de ahí `requireTenantOwner`
 * además de `hasAddon()` -- nunca un miembro de equipo invitado, mismo
 * criterio que Facturación.
 */

const express = require('express');
const router = express.Router();
const { requireTenantOwner } = require('../middleware/auth');
const { hasAddon } = require('../services/addonAccess');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { encrypt } = require('../utils/encryptionHelper');
const { provisionSmsNumberForTenant } = require('../services/telnyxSmsProvisioning');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e.message || fallback));

const LOCKED_MESSAGE = 'Telnyx SMS/WhatsApp es un addon pago. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'telnyx_sms_purchased');

// Mismo patrón que voiceInstanceId/channelCredentialsInstanceId -- un
// instance_id determinístico por tenant, para que reactivar nunca cree una
// fila duplicada.
const telnyxSmsInstanceId = (tenantId) => `telnyx_sms_${tenantId.substring(0, 8)}`;

async function getTelnyxSmsSession(tenantId) {
    const { data, error } = await db()
        .from('whatsapp_sessions')
        .select('instance_id, external_mapping_key, status, updated_at')
        .eq('tenant_id', tenantId)
        .eq('provider', 'telnyx')
        .maybeSingle();
    if (error) throw error;
    return data;
}

// GET /api/saas/telnyx-sms/status
router.get('/status', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const purchased = await hasPurchasedAddon(req);
        const session = await getTelnyxSmsSession(tenantId);

        res.json({
            purchased,
            provisioned: !!session,
            active: session?.status === 'active',
            phoneNumber: session?.external_mapping_key || null
        });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/telnyx-sms/activate
router.post('/activate', requireTenantOwner, async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const existing = await getTelnyxSmsSession(tenantId);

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

        const { phoneNumber, phoneNumberId, messagingProfileId } = await provisionSmsNumberForTenant({
            countryCode: req.body?.countryCode || 'US'
        });

        const instanceId = telnyxSmsInstanceId(tenantId);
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
                value: JSON.stringify({ phoneNumberId, messagingProfileId }),
                // telnyx_phone_number en la forma exacta que lee
                // TelnyxAdapter (services/telnyxAdapter.js) para poder
                // mandar/recibir de verdad con este número real.
                credentials_encrypted: encrypt(JSON.stringify({
                    telnyx_phone_number: phoneNumber,
                    phoneNumberId,
                    messagingProfileId
                })),
                external_mapping_key: phoneNumber,
                tenant_id: tenantId,
                provider: 'telnyx',
                status: 'active',
                company_name: owner?.company_name || owner?.full_name || 'ALEX IO',
                updated_at: new Date().toISOString()
            }, { onConflict: 'instance_id' });

        if (error) throw error;

        console.log(`[TelnyxSms] ✅ Número real aprovisionado para tenant ${tenantId.substring(0, 8)}...: ${phoneNumber}`);
        res.json({ success: true, phoneNumber, reactivated: false });
    } catch (e) {
        console.error('[TelnyxSms] Error en /activate:', e.message);
        res.status(500).json({ error: safeMsg(e, 'No se pudo activar Telnyx SMS/WhatsApp. Intentá de nuevo en unos minutos.') });
    }
});

// POST /api/saas/telnyx-sms/deactivate
//
// Pausa suave -- deja el número asignado (ya se pagó por él, liberarlo de
// verdad requeriría un flujo de cancelación aparte con Telnyx, fuera de
// alcance de esta fase). Mismo criterio que voice-agent/deactivate.
router.post('/deactivate', requireTenantOwner, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const existing = await getTelnyxSmsSession(tenantId);
        if (!existing) {
            return res.status(404).json({ error: 'Todavía no activaste Telnyx SMS/WhatsApp.' });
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
