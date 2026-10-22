// server/routes/admin/tenantsSessionsRoutes.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- gestión de tenants y sesiones de WhatsApp (estado
// de bots). Montado dentro de adminRoutes.js, que ya aplica
// authenticateTenant + requireRole('SUPERADMIN') + el chequeo de
// Supabase antes de delegar acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ==========================================
// TENANTS / CLIENTS
// ==========================================

// 17 julio 2026: sin llamadores en el frontend (confirmado con grep --
// el listado real de tenants usa GET /api/superadmin/tenants, distinto
// archivo). Tenía el mismo bug de columna que el PATCH de abajo
// (users.tenant_id no existe, users.id es la PK real) -- corregido para
// no ser una trampa si alguien lo cablea en el futuro, aunque hoy la
// tabla `tenants` está vacía y este endpoint siempre devolvería [].
router.get('/tenants', async (req, res) => {
    try {
        const { data: tenants, error: tErr } = await supabaseAdmin.from('tenants').select('*');
        if (tErr) throw tErr;

        const { data: users, error: uErr } = await supabaseAdmin.from('users').select('id, monthly_message_limit, campaign_credits_balance');
        if (uErr) throw uErr;

        const userMap = users.reduce((acc, u) => {
            acc[u.id] = u;
            return acc;
        }, {});

        const combined = tenants.map(t => ({
            ...t,
            monthly_message_limit: userMap[t.tenant_id]?.monthly_message_limit || 0,
            campaign_credits_balance: userMap[t.tenant_id]?.campaign_credits_balance || 0
        }));

        res.json({ success: true, data: combined });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/tenants/:tenantId', async (req, res) => {
    const { tenantId } = req.params;
    const { plan, worker_id, status, monthly_message_limit, campaign_credits_balance } = req.body;

    try {
        if (plan || worker_id || status) {
            const { error: tErr } = await supabaseAdmin.from('tenants')
                .update({ plan, worker_id, status })
                .eq('tenant_id', tenantId);
            if (tErr) throw tErr;
        }

        if (monthly_message_limit !== undefined || campaign_credits_balance !== undefined || plan !== undefined) {
            // 17 julio 2026: usaba .eq('tenant_id', tenantId) -- users no tiene
            // columna tenant_id, su PK es `id` (mismo id que tenantId acá). Esto
            // tiraba 42703 (column does not exist) siempre -- el cambio de plan
            // desde este modal (Editar Cliente, con Worker Asignado) nunca se
            // guardaba, aunque el frontend mostraba éxito (bug aparte, ver
            // client/src/api.js). set-plan (superadmin.js) ya usaba .eq('id', ...)
            // correctamente -- mismo patrón acá.
            const { error: uErr } = await supabaseAdmin.from('users')
                .update({ monthly_message_limit, campaign_credits_balance, plan })
                .eq('id', tenantId);
            if (uErr) throw uErr;
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.delete('/tenants/:tenantId', async (req, res) => {
    const { tenantId } = req.params;
    try {
        // 1. Delete child records first to avoid foreign key violations
        try { await supabaseAdmin.from('whatsapp_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('bots').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('bot_configs').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('leads').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('campaigns').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('customer_memories').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('document_chunks').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('ai_usage_logs').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('partners').delete().eq('user_id', tenantId); } catch (e) {}

        // --- NEW CASCADING DELETES ---
        try { await supabaseAdmin.from('user_accessibility_profiles').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('conversation_analyses').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('support_tickets').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('telegram_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('line_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('connector_status').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('tenant_connector_permissions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('appointment_booking_states').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('appointments').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('provider_notifications').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('patient_attendance_history').delete().eq('tenant_id', tenantId); } catch (e) {}
        // -----------------------------

        // La tabla 'tenants' existe pero tiene 0 registros y no se usa
        try { await supabaseAdmin.from('tenants').delete().eq('tenant_id', tenantId); } catch (e) {}

        // 2. Delete parent user record last
        const { error: userError } = await supabaseAdmin.from('users').delete().eq('id', tenantId);
        if (userError) {
            console.error('[SuperAdmin] Failed to delete user row:', userError.message);
        }

        // 3. Delete the auth user
        const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(tenantId);
        if (authError) {
            console.warn('[SuperAdmin] Failed to delete auth user:', authError.message);
        }

        res.json({ success: true, message: 'Cliente eliminado correctamente' });
    } catch (err) {
        console.error('[SuperAdmin] Delete tenant error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// WHATSAPP SESSIONS (BOT STATUS)
// ==========================================

router.get('/sessions', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('whatsapp_sessions')
            .select('*, tenants(nombre)')
            .order('last_seen', { ascending: false });
        if (error) throw error;
        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/reconnect/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    try {
        // If it's on this server, we can restart it. If it's on another, we should ideally forward the request.
        // For now, since we're in early v5, we'll assume it's handled locally or the dashboard handles the URL.
        const { restartSaasInstance } = require('../../services/whatsappSaas');
        if (restartSaasInstance) {
            await restartSaasInstance(instanceId);
            res.json({ success: true, message: 'Reconnection triggered locally' });
        } else {
            res.status(404).json({ error: 'Local restart not available' });
        }
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
