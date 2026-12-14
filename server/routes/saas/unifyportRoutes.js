/**
 * unifyportRoutes.js — alta, autorización y baja de cuentas de canal vía
 * UnifyPort (hoy: TikTok). Requiere tenant autenticado (se monta con
 * `authenticateTenant`).
 *
 * Flujo QR de TikTok (doc de UnifyPort):
 *   POST /            { nombre, instanceId }      -> crea la cuenta en UnifyPort
 *   POST /:id/qr/start                            -> arranca el QR
 *   POST /:id/qr/check                            -> estado (QR disponible / escaneado)
 *   GET  /:id                                     -> estado de la cuenta
 *   DELETE /:id                                   -> baja
 *
 * La cuenta queda ligada al tenant y a una instancia (`instanceId`), que es lo
 * que el webhook usa para rutear los mensajes entrantes al bot correcto.
 */

const express = require('express');
const router = express.Router();

const unifyport = require('../../services/unifyportAPI');
const { supabaseAdmin, supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { verifyInstanceOwnership } = require('../../services/whatsapp/instanceOwnership');
const { logError } = require('../../utils/logger');

const db = () => supabaseAdmin || supabase;

function tenantDe(req) {
    return req.auth?.tenantId || req.tenant?.id || null;
}

async function cuentaDelTenant(accountId, tenantId) {
    if (!isSupabaseEnabled || !db()) return null;
    const { data } = await db()
        .from('unifyport_accounts')
        .select('*')
        .eq('account_id', accountId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    return data || null;
}

// Lista de cuentas del tenant: la UI la usa para saber si ya hay una conexión
// y en qué estado, sin tener que recordar el accountId en el navegador.
router.get('/', async (req, res) => {
    const tenantId = tenantDe(req);
    if (!tenantId) return res.status(401).json({ error: 'sin_tenant' });
    if (!isSupabaseEnabled || !db()) return res.json({ cuentas: [] });
    try {
        const { data, error } = await db()
            .from('unifyport_accounts')
            .select('account_id, instance_id, provider, status, requiere_reauth, runtime_status, authorized_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return res.json({ cuentas: data || [] });
    } catch (err) {
        logError(`[UnifyPort] Lista falló: ${err.message}`);
        return res.status(502).json({ error: 'unifyport_error' });
    }
});

router.post('/', async (req, res) => {
    const tenantId = tenantDe(req);
    const { nombre, instanceId, authMode, provider } = req.body || {};
    // 14 dic 2026: el alta era solo TikTok. UnifyPort soporta X, Facebook,
    // WhatsApp, Telegram, LINE y Zalo con el mismo transporte (adapter y
    // webhook ya son agnosticos); lo unico que faltaba era elegir el canal.
    const PROVEEDORES = ['tiktok', 'x', 'twitter', 'facebook', 'whatsapp', 'telegram', 'line', 'zalo', 'whatsapp-protocol'];
    const proveedor = PROVEEDORES.includes(String(provider || '').toLowerCase()) ? String(provider).toLowerCase() : 'tiktok';
    if (!tenantId) return res.status(401).json({ error: 'sin_tenant' });
    if (!nombre) return res.status(400).json({ error: 'falta_nombre' });
    if (!instanceId) return res.status(400).json({ error: 'falta_instanceId' });
    if (!unifyport.configurado()) {
        return res.status(503).json({ error: 'unifyport_no_configurado' });
    }

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'bot_no_encontrado' });
    }

    try {
        const creada = await unifyport.crearCuenta({
            nombre,
            authMode: authMode === 'session' ? 'session' : 'qrcode',
            provider: proveedor,
        });
        const cuenta = creada?.data || creada;
        const accountId = cuenta?.id || cuenta?.account_id;
        if (!accountId) throw new Error('UnifyPort no devolvió id de cuenta');

        if (isSupabaseEnabled && db()) {
            await db().from('unifyport_accounts').upsert({
                tenant_id: tenantId,
                instance_id: instanceId,
                account_id: accountId,
                provider: proveedor,
                status: cuenta?.status || 'pending_auth',
                created_at: new Date().toISOString(),
            }, { onConflict: 'account_id' });
        }

        return res.status(201).json({ accountId, status: cuenta?.status || 'pending_auth' });
    } catch (err) {
        logError(`[UnifyPort] Alta falló: ${err.message}`);
        return res.status(502).json({ error: 'unifyport_error', detalle: err.message });
    }
});

router.post('/:accountId/qr/start', async (req, res) => {
    const tenantId = tenantDe(req);
    const cuenta = await cuentaDelTenant(req.params.accountId, tenantId);
    if (!cuenta) return res.status(404).json({ error: 'cuenta_no_encontrada' });

    try {
        const r = await unifyport.iniciarQr(req.params.accountId);
        // Puede no traer el QR todavía: es un estado válido (waiting_for_qr).
        return res.json({ ok: true, auth: r?.data || r || null });
    } catch (err) {
        logError(`[UnifyPort] QR start falló: ${err.message}`);
        return res.status(502).json({ error: 'unifyport_error', detalle: err.message });
    }
});

router.post('/:accountId/qr/check', async (req, res) => {
    const tenantId = tenantDe(req);
    const cuenta = await cuentaDelTenant(req.params.accountId, tenantId);
    if (!cuenta) return res.status(404).json({ error: 'cuenta_no_encontrada' });

    try {
        const r = await unifyport.consultarQr(req.params.accountId);
        const datos = r?.data || r || {};
        if (datos.status === 'authorized' && isSupabaseEnabled && db()) {
            await db().from('unifyport_accounts')
                .update({ status: 'authorized', authorized_at: new Date().toISOString() })
                .eq('account_id', req.params.accountId);
        }
        return res.json({ ok: true, auth: datos });
    } catch (err) {
        logError(`[UnifyPort] QR check falló: ${err.message}`);
        return res.status(502).json({ error: 'unifyport_error', detalle: err.message });
    }
});

router.get('/:accountId', async (req, res) => {
    const tenantId = tenantDe(req);
    const cuenta = await cuentaDelTenant(req.params.accountId, tenantId);
    if (!cuenta) return res.status(404).json({ error: 'cuenta_no_encontrada' });

    try {
        const r = await unifyport.estadoCuenta(req.params.accountId);
        return res.json({ ok: true, cuenta: r?.data || r || null });
    } catch (err) {
        return res.status(502).json({ error: 'unifyport_error', detalle: err.message });
    }
});

router.delete('/:accountId', async (req, res) => {
    const tenantId = tenantDe(req);
    const cuenta = await cuentaDelTenant(req.params.accountId, tenantId);
    if (!cuenta) return res.status(404).json({ error: 'cuenta_no_encontrada' });

    try {
        await unifyport.eliminarCuenta(req.params.accountId);
        if (isSupabaseEnabled && db()) {
            await db().from('unifyport_accounts').delete().eq('account_id', req.params.accountId);
        }
        return res.json({ ok: true });
    } catch (err) {
        logError(`[UnifyPort] Baja falló: ${err.message}`);
        return res.status(502).json({ error: 'unifyport_error', detalle: err.message });
    }
});

module.exports = router;
