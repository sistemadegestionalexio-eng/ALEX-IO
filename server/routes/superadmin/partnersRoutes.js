/**
 * server/routes/superadmin/partnersRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. Partners/afiliados,
 * paquetes White Label, y payouts de comisiones.
 */
const express = require('express');
const router = express.Router();
const { db, supabase, supabaseAdmin, safeError, logAdminAction, normalizeDomain, normalizePartnerBranding } = require('./_shared');

// ── GET /api/superadmin/partners ──────────────────────────────
router.get('/partners', async (req, res) => {
    try {
        const { data, error } = await db
            .from('partners')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ partners: data || [] });
    } catch (e) {
        console.error('[SUPERADMIN] /partners error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partner-action ───────────────────────
router.post('/partner-action', async (req, res) => {
    const { partnerId, action, value } = req.body;
    if (!partnerId || !action) return res.status(400).json({ error: 'Faltan parámetros' });

    try {
        let update = {};
        if (action === 'set_type') update.type = value;
        if (action === 'set_status') update.status = value;

        if (Object.keys(update).length > 0) {
            update.updated_at = new Date().toISOString();
            const { error } = await db.from('partners').update(update).eq('id', partnerId);
            if (error) throw error;
        }

        await logAdminAction(req, `partner_action:${action}`, null, { partnerId, value });
        res.json({ success: true, message: `Partner ${partnerId} actualizado.` });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/create-full ──────────────────────
router.post('/partners/create-full', async (req, res) => {
    try {
        const { email, password, company_name, type, website } = req.body;
        if (!email || !password || !company_name) {
            return res.status(400).json({ error: 'Faltan parámetros: email, password, company_name' });
        }

        if (!supabaseAdmin) {
            return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
        }

        // 1. Create User in Supabase Auth
        const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { role: 'PARTNER', plan: 'PRO' }
        });

        if (authError) {
            return res.status(400).json({ error: authError.message });
        }

        const userId = authData.user.id;

        // 2. Insert into public.users (using upsert to avoid duplicate key violations from automatic triggers)
        const { error: insertUserError } = await db.from('users').upsert({
            id: userId,
            email,
            full_name: company_name,
            company_name,
            plan: 'pro',
            subscription_status: 'active',
            monthly_message_limit: 30000,
            monthly_messages_used: 0
        });

        if (insertUserError) {
            console.warn('[SUPERADMIN] Error insertando usuario en tabla public.users:', insertUserError.message);
        }

        // 3. Insert into partners
        const baseCode = company_name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
        const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const referralCode = `${baseCode}${suffix}`;
        const referralSlug = referralCode.toLowerCase();
        const cleanDomain = normalizeDomain(website);

        const { data: partner, error: partnerError } = await db
            .from('partners')
            .insert({
                user_id: userId,
                type: type || 'reseller',
                referral_code: referralCode,
                referral_slug: referralSlug,
                company_name: company_name,
                custom_domain: cleanDomain,
                status: 'active',
                is_white_label: (type === 'reseller'),
                payout_email: email,
                logo_url: req.body.logo_url || null,
                white_label_logo_url: req.body.logo_url || null,
                brand_color: req.body.brand_color || '#3B82F6',
                white_label_brand_color: req.body.brand_color || '#3B82F6',
                white_label_primary_color: req.body.brand_color || '#3B82F6'
            })
            .select()
            .single();

        if (partnerError) {
            return res.status(400).json({ error: partnerError.message });
        }

        await logAdminAction(req, 'create_partner_full', userId, { company_name, type, website });
        res.status(201).json({ success: true, partner, user_id: userId });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create-full error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/create ──────────────────────
router.post('/partners/create', async (req, res) => {
    try {
        const { user_id, company_name, type } = req.body;
        if (!user_id || !company_name) return res.status(400).json({ error: 'Faltan parámetros user_id o company_name' });

        const baseCode = company_name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
        const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const referralCode = `${baseCode}${suffix}`;
        const referralSlug = referralCode.toLowerCase();

        const { data: partner, error } = await db
            .from('partners')
            .insert({
                user_id: user_id,
                type: type || 'reseller',
                referral_code: referralCode,
                referral_slug: referralSlug,
                company_name: company_name,
                status: 'active',
                is_white_label: (type === 'reseller'),
                payout_email: 'payout@example.com' // Dummy, they can update later
            })
            .select()
            .single();

        if (error) throw error;

        // Asignar el rol PARTNER al usuario si no lo tiene (opcional, o confiar en claims)
        // Ya que la tabla auth.users es de supabase, quizas req.auth deba manejar el rol,
        // pero vamos a setear raw_user_meta_data si es posible:
        try {
            if (supabaseAdmin) {
                const { data: userObj } = await supabaseAdmin.auth.admin.getUserById(user_id);
                if (userObj && userObj.user) {
                    let meta = userObj.user.user_metadata || {};
                    if (meta.role !== 'SUPERADMIN') {
                        meta.role = 'PARTNER';
                        await supabaseAdmin.auth.admin.updateUserById(user_id, { user_metadata: meta });
                    }
                }
            }
        } catch (authErr) {
            console.warn('[SUPERADMIN] No se pudo actualizar el rol del usuario en auth.users', authErr.message);
        }

        await logAdminAction(req, 'create_partner', user_id, { company_name, type });
        res.status(201).json({ success: true, partner });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});


// ── GET /api/superadmin/partners/white-label-overview ─────────
router.get('/partners/white-label-overview', async (req, res) => {
    try {
        const { data, error } = await db
            .from('partners')
            .select('*')
            .eq('is_white_label', true)
            .order('reseller_package_active_count', { ascending: false });

        if (error) throw error;

        res.json({ success: true, agencies: data });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/white-label-overview error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/assign-package ──────────
router.post('/partners/:id/assign-package', async (req, res) => {
    try {
        const { id } = req.params;
        const { package: pkg, expires_months } = req.body;

        if (!['package_10', 'package_30', 'package_50'].includes(pkg)) {
            return res.status(400).json({ error: 'Paquete inválido. Use package_10, package_30 o package_50.' });
        }

        const limits = { 'package_10': 10, 'package_30': 30, 'package_50': 50 };
        const limit = limits[pkg];

        let expiresAt = new Date();
        expiresAt.setMonth(expiresAt.getMonth() + (expires_months || 1));

        const { data, error } = await db
            .from('partners')
            .update({
                reseller_package: pkg,
                reseller_package_limit: limit,
                reseller_package_expires_at: expiresAt.toISOString(),
                is_white_label: true
            })
            .eq('id', id)
            .eq('type', 'reseller')
            .select()
            .single();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Partner no encontrado o no es tipo reseller' });

        await logAdminAction(req, 'assign_partner_package', null, { partnerId: id, package: pkg, expires_months });
        res.json({ success: true, partner: data });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/assign-package error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/link-tenant ─────────────
router.post('/partners/:id/link-tenant', async (req, res) => {
    try {
        const { id } = req.params;
        const { tenant_id } = req.body;
        if (!tenant_id) return res.status(400).json({ error: 'tenant_id requerido' });

        // Get partner data
        const { data: partner, error: pError } = await db
            .from('partners')
            .select('reseller_package_limit, reseller_package_active_count, is_white_label, company_name, white_label_brand_name')
            .eq('id', id)
            .single();

        if (pError || !partner) throw new Error('Partner no encontrado');
        if (!partner.is_white_label) throw new Error('El partner no es una agencia White Label');

        // Assign to user
        const { error: userUpdateError } = await db
            .from('users')
            .update({ managed_by_partner_id: id })
            .eq('id', tenant_id);

        if (userUpdateError) throw userUpdateError;

        // Recount and check limit warning
        const { count } = await db
            .from('users')
            .select('id', { count: 'exact', head: true })
            .eq('managed_by_partner_id', id);

        const activeCount = count || 0;
        const limitReached = activeCount >= partner.reseller_package_limit;

        if (limitReached) {
            await db.from('lead_alerts').insert({
                tenant_id: 'superadmin',
                type: 'partner_limit_exceeded',
                message: `⚠️ "${partner.white_label_brand_name || partner.company_name}" superó su límite de ${partner.reseller_package_limit} licencias (tiene ${activeCount}). Considerar actualizar paquete.`,
            }).catch(() => {});
        }

        const { error: partnerUpdateError } = await db
            .from('partners')
            .update({ reseller_package_active_count: activeCount })
            .eq('id', id);

        if (partnerUpdateError) throw partnerUpdateError;

        await logAdminAction(req, 'link_tenant_to_partner', tenant_id, { partnerId: id });
        res.json({
            success: true,
            warning: limitReached ? 'El partner superó o alcanzó su límite de paquete con esta asignación.' : null,
            newCount: activeCount
        });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/link-tenant error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/create-payout ───────────
// Afiliados: cierra el último eslabón de la cadena de comisiones. Antes
// de esto no existía en ningún lado del código un INSERT a `payouts` --
// PATCH /api/partners/admin/payouts/:id/approve (routes/partners.js) ya
// existe y marca un payout YA CREADO como pagado, pero sin este endpoint
// no había forma de crear ese payout primero. Junta todas las comisiones
// 'approved' (ya pasaron la ventana de clearance) sin payout asignado
// todavía, las suma, crea la fila real de payout, y las linkea -- deja
// todo listo para que el dueño transfiera la plata afuera del sistema y
// recién ahí lo marque pagado con el endpoint que ya existía.
router.post('/partners/:id/create-payout', async (req, res) => {
    try {
        const { id } = req.params;

        const { data: partner, error: partnerErr } = await db
            .from('partners')
            .select('id, payout_method, payout_email, status')
            .eq('id', id)
            .maybeSingle();

        if (partnerErr) throw partnerErr;
        if (!partner) return res.status(404).json({ error: 'Partner no encontrado' });

        const { data: pendingCommissions, error: commErr } = await db
            .from('commissions')
            .select('id, commission_amount, currency')
            .eq('partner_id', id)
            .eq('status', 'approved')
            .is('payout_id', null);

        if (commErr) throw commErr;

        if (!pendingCommissions || pendingCommissions.length === 0) {
            return res.status(400).json({ error: 'Este partner no tiene comisiones aprobadas pendientes de pago.' });
        }

        const currency = pendingCommissions[0].currency || 'USD';
        const totalAmount = pendingCommissions.reduce((sum, c) => sum + parseFloat(c.commission_amount || 0), 0);

        const { data: payout, error: payoutErr } = await db
            .from('payouts')
            .insert({
                partner_id: id,
                amount: totalAmount,
                currency,
                payout_provider: partner.payout_method || 'manual',
                status: 'pending',
                notes: `Payout de ${pendingCommissions.length} comisión(es) creado desde SuperAdmin`,
            })
            .select()
            .single();

        if (payoutErr) throw payoutErr;

        const commissionIds = pendingCommissions.map(c => c.id);
        const { error: linkErr } = await db
            .from('commissions')
            .update({ payout_id: payout.id })
            .in('id', commissionIds);

        if (linkErr) throw linkErr;

        await logAdminAction(req, 'create_payout', id, {
            payoutId: payout.id, amount: totalAmount, currency, commissionCount: commissionIds.length
        });

        res.status(201).json({ success: true, payout, commissionCount: commissionIds.length });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create-payout error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── DELETE /api/superadmin/partners/:id ───────────────────────
router.delete('/partners/:id', async (req, res) => {
    try {
        const partnerId = req.params.id;

        // 1. Unlink tenants (managed_by_partner_id = NULL)
        const { error: unlinkError } = await db
            .from('users')
            .update({ managed_by_partner_id: null })
            .eq('managed_by_partner_id', partnerId);
        if (unlinkError) throw unlinkError;

        // 2. Delete partner notifications (lead_alerts)
        const { data: partnerData } = await db.from('partners').select('user_id').eq('id', partnerId).single();
        if (partnerData) {
            await db.from('lead_alerts').delete().eq('user_id', partnerData.user_id);
        }

        // 3. Delete the partner row
        const { error: deleteError } = await db
            .from('partners')
            .delete()
            .eq('id', partnerId);
        if (deleteError) throw deleteError;

        await logAdminAction(req, 'delete_partner', { partnerId });
        res.json({ success: true, message: 'Partner eliminado y tenants desvinculados correctamente.' });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/:id delete error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// --- WHITE LABEL MANAGEMENT ---
router.get('/white-label-partners', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('partners')
            .select(`
                id, user_id, status, is_white_label,
                white_label_brand_name, company_name,
                white_label_logo_url, logo_url,
                white_label_primary_color, white_label_brand_color, brand_color,
                white_label_secondary_color, custom_domain, white_label_support_email,
                users:users!managed_by_partner_id (count)
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;
        const normalized = data.map(normalizePartnerBranding);
        res.json(normalized);
    } catch (err) {
        console.error('[SuperAdmin] Get White Label Partners Error:', err.message);
        res.status(500).json({ error: 'Failed to fetch white label partners' });
    }
});

router.patch('/white-label-partners/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { is_white_label } = req.body;

        const { data, error } = await supabase
            .from('partners')
            .update({ is_white_label })
            .eq('id', id)
            .select()
            .single();

        if (error) throw error;
        await logAdminAction(req, 'toggle_white_label', null, { partnerId: id, is_white_label });
        res.json({ success: true, partner: data });
    } catch (err) {
        console.error('[SuperAdmin] Update White Label Partner Error:', err.message);
        res.status(500).json({ error: 'Failed to update white label status' });
    }
});

module.exports = router;
