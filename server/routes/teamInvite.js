/**
 * server/routes/teamInvite.js
 *
 * Multi-usuario por tenant (ver CLAUDE.md): flujo público (sin JWT -- el
 * invitado todavía no tiene cuenta) para que la persona invitada vea el
 * contexto de la invitación y la acepte creando su propia cuenta de
 * Supabase Auth. Seguridad vía token HMAC firmado
 * (server/utils/followupApprovalToken.js, kind='team_invite'), mismo
 * esquema ya usado para aprobaciones del agente de seguimiento -- no se
 * inventa un cuarto esquema de firma.
 */

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { validate, teamAcceptSchema } = require('../middleware/validators');
const { supabaseAdmin, supabase } = require('../services/supabaseClient');
const { verifyApprovalToken } = require('../utils/followupApprovalToken');

const db = supabaseAdmin || supabase;

const teamAcceptLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === 'production' ? 20 : 100,
    message: { error: 'Demasiados intentos. Esperá antes de reintentar.', code: 'TEAM_ACCEPT_LIMIT_EXCEEDED' },
    standardHeaders: true,
    legacyHeaders: false
});

async function loadPendingMember(token) {
    const decoded = verifyApprovalToken(token);
    if (!decoded || decoded.kind !== 'team_invite' || decoded.action !== 'approve') {
        return { error: 'INVALID_TOKEN' };
    }

    const { data: member, error } = await db
        .from('team_members')
        .select('id, tenant_id, email, status')
        .eq('id', decoded.queueId)
        .maybeSingle();

    if (error || !member) return { error: 'NOT_FOUND' };
    if (member.status === 'revoked') return { error: 'REVOKED' };
    if (member.status === 'active') return { error: 'ALREADY_ACCEPTED' };

    return { member };
}

router.get('/:token', teamAcceptLimiter, async (req, res) => {
    const { member, error } = await loadPendingMember(req.params.token);
    if (error) {
        return res.status(400).json({ error: errorMessage(error), code: error });
    }

    const { data: owner } = await db
        .from('users')
        .select('company_name, full_name')
        .eq('id', member.tenant_id)
        .maybeSingle();

    res.json({
        email: member.email,
        tenantName: owner?.company_name || owner?.full_name || 'este negocio'
    });
});

router.post('/accept', teamAcceptLimiter, validate(teamAcceptSchema), async (req, res) => {
    const { token, password } = req.body;
    const { member, error } = await loadPendingMember(token);
    if (error) {
        return res.status(400).json({ error: errorMessage(error), code: error });
    }

    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El registro requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.' });
    }

    try {
        // MVP: no se fusiona una cuenta de Supabase Auth ya existente a un
        // segundo tenant -- mismo patrón exacto que POST /api/auth/register
        // (index.js): se intenta crear la cuenta y se atrapa el error real
        // de Supabase en vez de un pre-chequeo con listUsers() (paginado,
        // poco confiable para confirmar "no existe" en un proyecto con
        // muchos usuarios).
        const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
            email: member.email,
            password,
            email_confirm: true,
            user_metadata: { role: 'TEAM_MEMBER' }
        });
        if (createErr) {
            if (createErr.message.includes('already been registered')) {
                return res.status(409).json({ error: 'Ya existe una cuenta con ese email. Contactá a soporte para vincularla a este equipo.', code: 'EMAIL_ALREADY_REGISTERED' });
            }
            throw createErr;
        }

        const { error: updateErr } = await db
            .from('team_members')
            .update({ user_id: created.user.id, status: 'active', accepted_at: new Date().toISOString() })
            .eq('id', member.id);
        if (updateErr) throw updateErr;

        res.json({ success: true });
    } catch (err) {
        console.error('[TeamInvite] Error en /accept:', err.message);
        res.status(500).json({ error: 'Error interno al aceptar la invitación.' });
    }
});

function errorMessage(code) {
    switch (code) {
        case 'INVALID_TOKEN': return 'Este link no es válido o fue manipulado.';
        case 'NOT_FOUND': return 'No se encontró esta invitación.';
        case 'REVOKED': return 'Esta invitación fue revocada.';
        case 'ALREADY_ACCEPTED': return 'Esta invitación ya fue aceptada.';
        default: return 'Error desconocido.';
    }
}

module.exports = router;
