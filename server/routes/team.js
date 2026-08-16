/**
 * server/routes/team.js
 *
 * Multi-usuario por tenant (ver CLAUDE.md): gestión del equipo desde el
 * dashboard, autenticada -- invitar/listar/revocar. Solo el dueño real de
 * la cuenta (requireTenantOwner, nunca un miembro invitado). El flujo de
 * aceptar la invitación es público y vive en routes/teamInvite.js.
 */

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { requireTenantOwner } = require('../middleware/auth');
const { validate, teamInviteSchema } = require('../middleware/validators');
const { supabaseAdmin, supabase } = require('../services/supabaseClient');
const { createApprovalToken } = require('../utils/followupApprovalToken');
const { sendOwnerAlertEmail } = require('../services/emailChannel');

const db = supabaseAdmin || supabase;

// Mismo criterio que signupLimiter (routes/signupVerification.js) --
// límite propio en vez de reusar el sensitiveLimiter local de index.js
// (evitaría un require circular).
const teamInviteLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === 'production' ? 20 : 100,
    message: { error: 'Demasiadas invitaciones en poco tiempo. Esperá antes de reintentar.', code: 'TEAM_INVITE_LIMIT_EXCEEDED' },
    standardHeaders: true,
    legacyHeaders: false
});

// authenticateTenant se aplica en el mount point (index.js), mismo
// criterio que el resto de los routers de /api/saas -- no se auto-aplica
// acá para no duplicarlo.

router.post('/invite', teamInviteLimiter, requireTenantOwner, validate(teamInviteSchema), async (req, res) => {
    const { email } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    try {
        const { data: existing } = await db
            .from('team_members')
            .select('id, status')
            .eq('tenant_id', req.tenant.id)
            .eq('email', normalizedEmail)
            .maybeSingle();

        if (existing?.status === 'active') {
            return res.status(409).json({ error: 'Esa persona ya forma parte de tu equipo.', code: 'ALREADY_ACTIVE' });
        }

        // Re-invitar tras revocar, o reenviar una invitación pendiente --
        // upsert sobre la fila existente (UNIQUE(tenant_id, email)) en vez
        // de insertar una fila nueva.
        const { data: member, error: upsertErr } = await db
            .from('team_members')
            .upsert({
                tenant_id: req.tenant.id,
                email: normalizedEmail,
                status: 'pending',
                invited_by: req.tenant.id,
                invited_at: new Date().toISOString(),
                user_id: null,
                accepted_at: null
            }, { onConflict: 'tenant_id,email' })
            .select('id')
            .single();

        if (upsertErr) throw upsertErr;

        const token = createApprovalToken(member.id, 'approve', 'team_invite');
        const acceptUrl = `${process.env.FRONTEND_URL || 'https://alexio.online'}/#/accept-invite?token=${token}`;

        const { data: owner } = await db
            .from('users')
            .select('company_name, full_name')
            .eq('id', req.tenant.id)
            .maybeSingle();
        const businessName = owner?.company_name || owner?.full_name || 'un negocio en ALEX IO';

        const emailResult = await sendOwnerAlertEmail({
            to: normalizedEmail,
            subject: `Te invitaron a unirte a ${businessName} en ALEX IO`,
            text: `Te invitaron a colaborar en ${businessName}.\n\nAceptá la invitación acá: ${acceptUrl}\n\nSi no esperabas este email, podés ignorarlo.`,
            html: `<p>Te invitaron a colaborar en <strong>${businessName}</strong>.</p><p><a href="${acceptUrl}">Aceptar invitación</a></p><p>Si no esperabas este email, podés ignorarlo.</p>`,
            tenantId: req.tenant.id
        });

        if (!emailResult?.success) {
            console.warn('[Team] No se pudo enviar el email de invitación:', emailResult?.error);
            return res.status(503).json({ error: 'No se pudo enviar el email de invitación. Probá de nuevo en unos minutos.', code: 'INVITE_EMAIL_FAILED' });
        }

        res.json({ success: true, memberId: member.id });
    } catch (err) {
        console.error('[Team] Error en /invite:', err.message);
        res.status(500).json({ error: 'Error interno al invitar.' });
    }
});

router.get('/', requireTenantOwner, async (req, res) => {
    try {
        const { data, error } = await db
            .from('team_members')
            .select('id, email, status, invited_at, accepted_at')
            .eq('tenant_id', req.tenant.id)
            .order('invited_at', { ascending: false });

        if (error) throw error;
        res.json({ members: data || [] });
    } catch (err) {
        console.error('[Team] Error en GET /:', err.message);
        res.status(500).json({ error: 'Error interno al listar el equipo.' });
    }
});

router.delete('/:id', requireTenantOwner, async (req, res) => {
    try {
        const { error } = await db
            .from('team_members')
            .update({ status: 'revoked' })
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id);

        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        console.error('[Team] Error en DELETE /:id:', err.message);
        res.status(500).json({ error: 'Error interno al revocar el acceso.' });
    }
});

module.exports = router;
