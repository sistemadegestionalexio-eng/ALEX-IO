/**
 * server/routes/saas/callCenterRoutes.js
 *
 * Call center humano parametrizable por tenant (ver
 * services/dialerCallCenterService.js, sql/75_DIALER_CALL_CENTER_AGENTS.sql)
 * -- autogestión de a quién transfiere el dialer (sales/collections) una
 * vez que un lead califica, y el horario de atención. Mismo patrón de
 * montaje que el resto de routes/saas/* -- confía en authenticateTenant
 * ya aplicado en index.js, sin guard propio.
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

router.get('/call-center/agents', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('dialer_human_agents')
            .select('id, name, phone_number, active, ring_order, created_at')
            .eq('tenant_id', req.tenant.id)
            .order('ring_order', { ascending: true });
        if (error) throw error;
        res.json({ agents: data || [] });
    } catch (err) {
        console.error('[CallCenter] Error listando agentes:', err.message);
        res.status(500).json({ error: 'No se pudieron listar los agentes.' });
    }
});

router.post('/call-center/agents', async (req, res) => {
    try {
        const { name, phoneNumber, ringOrder } = req.body || {};
        if (!name || !phoneNumber) {
            return res.status(400).json({ error: 'name y phoneNumber son requeridos.' });
        }
        const { data, error } = await supabase
            .from('dialer_human_agents')
            .insert({ tenant_id: req.tenant.id, name, phone_number: phoneNumber, ring_order: Number(ringOrder) || 0 })
            .select('id, name, phone_number, active, ring_order, created_at')
            .single();
        if (error) throw error;
        res.json({ agent: data });
    } catch (err) {
        console.error('[CallCenter] Error creando agente:', err.message);
        res.status(500).json({ error: 'No se pudo crear el agente.' });
    }
});

router.put('/call-center/agents/:id', async (req, res) => {
    try {
        const { name, phoneNumber, active, ringOrder } = req.body || {};
        const update = { updated_at: new Date().toISOString() };
        if (name !== undefined) update.name = name;
        if (phoneNumber !== undefined) update.phone_number = phoneNumber;
        if (active !== undefined) update.active = !!active;
        if (ringOrder !== undefined) update.ring_order = Number(ringOrder) || 0;

        const { data, error } = await supabase
            .from('dialer_human_agents')
            .update(update)
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) return res.status(404).json({ error: 'Agente no encontrado.' });
        res.json({ updated: true });
    } catch (err) {
        console.error('[CallCenter] Error actualizando agente:', err.message);
        res.status(500).json({ error: 'No se pudo actualizar el agente.' });
    }
});

router.delete('/call-center/agents/:id', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('dialer_human_agents')
            .delete()
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) return res.status(404).json({ error: 'Agente no encontrado.' });
        res.json({ deleted: true });
    } catch (err) {
        console.error('[CallCenter] Error borrando agente:', err.message);
        res.status(500).json({ error: 'No se pudo borrar el agente.' });
    }
});

router.get('/call-center/hours', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('business_settings')
            .select('dialer_call_center_hours_start, dialer_call_center_hours_end, timezone')
            .eq('tenant_id', req.tenant.id)
            .maybeSingle();
        if (error) throw error;
        res.json({
            hoursStart: data?.dialer_call_center_hours_start || null,
            hoursEnd: data?.dialer_call_center_hours_end || null,
            timezone: data?.timezone || 'America/Mexico_City'
        });
    } catch (err) {
        console.error('[CallCenter] Error leyendo horario:', err.message);
        res.status(500).json({ error: 'No se pudo leer el horario.' });
    }
});

router.put('/call-center/hours', async (req, res) => {
    try {
        const { hoursStart, hoursEnd } = req.body || {};
        if (hoursStart && !TIME_RE.test(hoursStart)) {
            return res.status(400).json({ error: 'hoursStart debe tener formato HH:MM (24hs).' });
        }
        if (hoursEnd && !TIME_RE.test(hoursEnd)) {
            return res.status(400).json({ error: 'hoursEnd debe tener formato HH:MM (24hs).' });
        }
        const { error } = await supabase
            .from('business_settings')
            .update({
                dialer_call_center_hours_start: hoursStart || null,
                dialer_call_center_hours_end: hoursEnd || null
            })
            .eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ updated: true });
    } catch (err) {
        console.error('[CallCenter] Error guardando horario:', err.message);
        res.status(500).json({ error: 'No se pudo guardar el horario.' });
    }
});

// --------------------------------------------------------------------
// Refinamiento automático del guion de ventas/cobranza (ver
// services/dialerPromptRefinementService.js) -- opt-in por tenant y por
// scriptType, apagado por default. Las sugerencias en sí se aprueban por
// el link firmado del email (nunca desde acá), esto solo prende/apaga el
// análisis y lista lo que hay.
// --------------------------------------------------------------------
router.get('/call-center/refinement-settings', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('business_settings')
            .select('dialer_sales_refinement_enabled, dialer_collections_refinement_enabled')
            .eq('tenant_id', req.tenant.id)
            .maybeSingle();
        if (error) throw error;
        res.json({
            salesEnabled: !!data?.dialer_sales_refinement_enabled,
            collectionsEnabled: !!data?.dialer_collections_refinement_enabled
        });
    } catch (err) {
        console.error('[CallCenter] Error leyendo config de refinamiento:', err.message);
        res.status(500).json({ error: 'No se pudo leer la configuración.' });
    }
});

router.put('/call-center/refinement-settings', async (req, res) => {
    try {
        const { salesEnabled, collectionsEnabled } = req.body || {};
        const update = {};
        if (salesEnabled !== undefined) update.dialer_sales_refinement_enabled = !!salesEnabled;
        if (collectionsEnabled !== undefined) update.dialer_collections_refinement_enabled = !!collectionsEnabled;
        const { error } = await supabase.from('business_settings').update(update).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ updated: true });
    } catch (err) {
        console.error('[CallCenter] Error guardando config de refinamiento:', err.message);
        res.status(500).json({ error: 'No se pudo guardar la configuración.' });
    }
});

router.get('/call-center/refinement-suggestions', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('dialer_prompt_refinement_queue')
            .select('id, script_type, rationale, confidence, sample_size, status, created_at, resolved_at, expires_at')
            .eq('tenant_id', req.tenant.id)
            .order('created_at', { ascending: false })
            .limit(20);
        if (error) throw error;
        res.json({ suggestions: data || [] });
    } catch (err) {
        console.error('[CallCenter] Error listando sugerencias:', err.message);
        res.status(500).json({ error: 'No se pudieron listar las sugerencias.' });
    }
});

module.exports = router;
