'use strict';
/**
 * ALEX IO — Partner API Routes
 * Endpoints for partner registration, referral tracking, and dashboard data.
 */

const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { authenticateTenant, requireRole, getJwtSecret } = require('../middleware/auth');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Rate limiter for referral click tracking (anti-abuse)
const clickLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: { error: 'Too many requests' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ─── AUTH MIDDLEWARE ──────────────────────────────────────────────────────────
// 5 nov 2026 (bug real encontrado probando el login de FEBA): esto validaba
// el token con `supabase.auth.getUser(token)`, como si fuera un JWT crudo de
// Supabase -- pero el login real de la app (Login.jsx -> POST
// /api/auth/session-exchange) emite su PROPIO JWT firmado con JWT_SECRET
// (mismo esquema que authenticateTenant en middleware/auth.js), no un token
// de sesión de Supabase. Cualquier partner que iniciara sesión normal
// recibía "Invalid token" acá -- nunca funcionó con el flujo de login real,
// no es algo que rompió la cuenta de FEBA en particular.
async function requirePartner(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });

  const token = auth.split(' ')[1];

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }

  // Check if user is a registered partner
  const { data: partner } = await supabase
    .from('partners')
    .select('*')
    .eq('user_id', decoded.tenantId)
    .single();

  if (!partner) return res.status(403).json({ error: 'Not a registered partner' });

  req.partner = partner;
  req.user = { id: decoded.tenantId, email: decoded.email };
  next();
}

// ─── PUBLIC: Register Referral Click ─────────────────────────────────────────
// POST /api/partners/click
router.post('/click', clickLimiter, async (req, res) => {
  try {
    const { referralCode } = req.body;
    if (!referralCode || typeof referralCode !== 'string') {
      return res.status(400).json({ error: 'referralCode required' });
    }

    // Find partner by code
    const { data: partner } = await supabase
      .from('partners')
      .select('id')
      .eq('referral_code', referralCode.toUpperCase())
      .eq('status', 'active')
      .single();

    if (!partner) return res.status(404).json({ error: 'Invalid referral code' });

    // Parse device info
    const ua = req.headers['user-agent'] || '';
    const isMobile = /mobile|android|iphone|ipad/i.test(ua);

    await supabase.from('referral_clicks').insert({
      partner_id: partner.id,
      referral_code: referralCode.toUpperCase(),
      ip_address: req.ip,
      user_agent: ua.substring(0, 255),
      device_type: isMobile ? 'mobile' : 'desktop',
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[Partners] Click error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── PUBLIC: Validate Referral Code (called on registration) ─────────────────
// GET /api/partners/validate/:code
router.get('/validate/:code', async (req, res) => {
  try {
    const code = req.params.code?.toUpperCase();
    const { data: partner } = await supabase
      .from('partners')
      .select('id, referral_code, company_name, type')
      .eq('referral_code', code)
      .eq('status', 'active')
      .single();

    if (!partner) return res.status(404).json({ valid: false });
    res.json({ valid: true, partner: { code: partner.referral_code, company: partner.company_name, type: partner.type } });
  } catch (err) {
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── PARTNER: Apply to become a partner ──────────────────────────────────────
// POST /api/partners/apply
router.post('/apply', async (req, res) => {
  try {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = auth.split(' ')[1];
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) return res.status(401).json({ error: 'Invalid token' });

    const { companyName, payoutEmail, payoutMethod = 'paypal', type = 'affiliate', taxId } = req.body;
    if (!companyName || !payoutEmail) return res.status(400).json({ error: 'companyName and payoutEmail are required' });

    // Generate unique referral code from company name
    const baseCode = companyName.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
    const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
    const referralCode = `${baseCode}${suffix}`;
    const referralSlug = referralCode.toLowerCase();

    const { data: partner, error: insertErr } = await supabase
      .from('partners')
      .insert({
        user_id: user.id,
        type,
        referral_code: referralCode,
        referral_slug: referralSlug,
        payout_email: payoutEmail,
        payout_method: payoutMethod,
        company_name: companyName,
        tax_id: taxId || null,
        status: 'pending_approval',
      })
      .select()
      .single();

    if (insertErr) {
      console.error('[Partners] Apply error:', insertErr);
      return res.status(500).json({ error: 'Could not create application' });
    }

    res.status(201).json({ ok: true, partner });
  } catch (err) {
    console.error('[Partners] Apply error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── PARTNER DASHBOARD: Main metrics ─────────────────────────────────────────
// GET /api/partners/dashboard
router.get('/dashboard', requirePartner, async (req, res) => {
  try {
    const partnerId = req.partner.id;

    // Referrals
    const { data: referrals } = await supabase
      .from('referrals')
      .select('*')
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false });

    // Commissions summary
    const { data: commissions } = await supabase
      .from('commissions')
      .select('*')
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false });

    // Payouts
    const { data: payouts } = await supabase
      .from('payouts')
      .select('*')
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false });

    // Referral Clicks (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const { data: clicks } = await supabase
      .from('referral_clicks')
      .select('id, created_at, device_type')
      .eq('partner_id', partnerId)
      .gte('created_at', thirtyDaysAgo.toISOString());

    // Fetch discount codes associated with this partner
    const { data: discountCodes } = await supabase
      .from('discount_codes')
      .select('*')
      .eq('partner_id', partnerId)
      .order('created_at', { ascending: false });

    // Compute summary metrics
    const activeClients = referrals?.filter(r => r.conversion_status === 'paying').length || 0;
    const churnedClients = referrals?.filter(r => r.conversion_status === 'churned').length || 0;
    const totalClients = referrals?.length || 0;
    const churnRate = totalClients > 0 ? ((churnedClients / totalClients) * 100).toFixed(1) : '0.0';
    const conversionRate = totalClients > 0 ? ((activeClients / totalClients) * 100).toFixed(1) : '0.0';

    const pendingCommission = commissions
      ?.filter(c => c.status === 'pending_clearance' || c.status === 'approved')
      .reduce((sum, c) => sum + parseFloat(c.commission_amount), 0) || 0;

    const paidCommission = commissions
      ?.filter(c => c.status === 'approved' && c.payout_id)
      .reduce((sum, c) => sum + parseFloat(c.commission_amount), 0) || 0;

    const mrr = commissions
      ?.filter(c => c.status !== 'refunded')
      .filter(c => c.billing_period === new Date().toISOString().slice(0, 7))
      .reduce((sum, c) => sum + parseFloat(c.amount), 0) || 0;

    const estimatedCommission = commissions
      ?.filter(c => c.billing_period === new Date().toISOString().slice(0, 7) && c.status !== 'refunded')
      .reduce((sum, c) => sum + parseFloat(c.commission_amount), 0) || 0;

    // --- White Label: Sub Tenants ---
    let subTenants = [];
    if (req.partner.is_white_label) {
      const { data } = await supabase
        .from('users')
        .select('id, full_name, company_name, email, plan, subscription_status, created_at')
        .eq('managed_by_partner_id', partnerId);
      
      if (data && data.length > 0) {
          const userIds = data.map(u => u.id);
          const { data: sessions } = await supabase
              .from('whatsapp_sessions')
              .select('tenant_id, status')
              .in('tenant_id', userIds);
          
          subTenants = data.map(u => {
              const session = sessions?.find(s => s.tenant_id === u.id);
              return { ...u, bot_status: session?.status || 'offline' };
          });
      }
    }

    res.json({
      partner: req.partner,
      metrics: {
        mrr,
        estimatedCommission,
        pendingCommission,
        paidCommission,
        activeClients,
        churnRate: parseFloat(churnRate),
        conversionRate: parseFloat(conversionRate),
        totalClicks: clicks?.length || 0,
      },
      referrals: referrals || [],
      commissions: commissions || [],
      payouts: payouts || [],
      clicks: clicks || [],
      discountCodes: discountCodes || [],
      subTenants: subTenants,
      referralLink: `https://alexio.online/register?ref=${req.partner.referral_code}`,
    });
  } catch (err) {
    console.error('[Partners] Dashboard error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── PARTNER: Marketing materials (11 sep 2026) ──────────────────────────────
// Catálogo de imágenes de oferta que solo el SuperAdmin sube (control de
// marca, decisión explícita del dueño -- ver POST /api/admin/marketing-assets
// en adminRoutes.js) -- acá el partner solo lee las activas, con SU propio
// link ya insertado en el texto para copiar. No toca el motor de
// atribución (referral_code), que ya funciona sin cambios.
// GET /api/partners/marketing-assets
router.get('/marketing-assets', requirePartner, async (req, res) => {
  try {
    const { data: assets, error } = await supabase
      .from('marketing_assets')
      .select('id, title, image_url, caption_template')
      .eq('active', true)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const referralLink = `https://alexio.online/register?ref=${req.partner.referral_code}`;
    const withCaption = (assets || []).map(a => ({
      id: a.id,
      title: a.title,
      imageUrl: a.image_url,
      caption: String(a.caption_template || '').split('{{link}}').join(referralLink),
    }));

    res.json({ assets: withCaption, referralLink });
  } catch (err) {
    console.error('[Partners] Marketing assets error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── PARTNER: Create custom coupon code ──────────────────────────────────────
// POST /api/partners/coupons
router.post('/coupons', requirePartner, async (req, res) => {
  try {
    const partnerId = req.partner.id;
    let { code, discountValue = 10 } = req.body;

    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: 'Código de cupón requerido' });
    }

    // Clean and validate code format
    const cleanedCode = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim();
    if (cleanedCode.length < 3 || cleanedCode.length > 20) {
      return res.status(400).json({ error: 'El código debe tener entre 3 y 20 caracteres alfanuméricos' });
    }

    // Check if code already exists
    const { data: existing } = await supabase
      .from('discount_codes')
      .select('id')
      .eq('code', cleanedCode)
      .maybeSingle();

    if (existing) {
      return res.status(400).json({ error: 'Este código de cupón ya está en uso' });
    }

    // Limit to max 3 custom coupons per partner
    const { count } = await supabase
      .from('discount_codes')
      .select('*', { count: 'exact', head: true })
      .eq('partner_id', partnerId);

    if (count >= 3) {
      return res.status(400).json({ error: 'Límite alcanzado: máximo 3 cupones por partner' });
    }

    const { data: newCoupon, error: insertErr } = await supabase
      .from('discount_codes')
      .insert({
        code: cleanedCode,
        partner_id: partnerId,
        discount_type: 'percent',
        discount_value: Math.min(25, Math.max(5, discountValue)), // between 5% and 25%
        applies_to: 'first_month',
        active: true
      })
      .select()
      .single();

    if (insertErr) {
      return res.status(500).json({ error: 'Error de base de datos al crear el cupón' });
    }

    res.status(201).json({ ok: true, coupon: newCoupon });
  } catch (err) {
    console.error('[Partners] Create coupon error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});


// ─── ADMIN: List all partners ─────────────────────────────────────────────────
// --- White Label Management (For Partners) ---
router.get('/white-label-config', requirePartner, async (req, res) => {
    try {
        const { data: partner, error } = await supabase
            .from('partners')
            .select('is_white_label, company_name, white_label_brand_name, white_label_logo_url, logo_url, white_label_brand_color, white_label_primary_color, brand_color, white_label_secondary_color, custom_domain, white_label_support_email, referral_slug, reseller_package, reseller_package_limit, reseller_package_active_count, reseller_package_expires_at')
            .eq('user_id', req.user.id)
            .single();

        if (error) throw error;
        
        // Map keys so that client gets them cleanly in both formats
        res.json({
            ...partner,
            brand_name: partner.white_label_brand_name || partner.company_name,
            logo_url: partner.white_label_logo_url || partner.logo_url,
            brand_color: partner.white_label_primary_color || partner.white_label_brand_color || partner.brand_color || '#3B82F6',
            primary_color: partner.white_label_primary_color || partner.white_label_brand_color || partner.brand_color || '#3B82F6',
            secondary_color: partner.white_label_secondary_color || '#1E293B'
        });
    } catch (err) {
        console.error('[Partners] Get WL Config Error:', err.message);
        res.status(500).json({ error: 'Failed to fetch white label configuration' });
    }
});

router.post('/white-label-config', requirePartner, async (req, res) => {
    try {
        // Nota: is_white_label solo lo activa/desactiva SuperAdmin, no el
        // propio partner -- el helper compartido no lo toca.
        //
        // Se busca por el partner ya resuelto en requirePartner (req.partner.id)
        // en vez de re-filtrar por user_id -- mismo registro, un solo lookup.
        const { updatePartnerBranding } = require('../services/partnerBrandingService');
        const data = await updatePartnerBranding(req.partner.id, req.body);

        res.json({
            success: true,
            partner: {
                ...data,
                brand_name: data.white_label_brand_name || data.company_name,
                logo_url: data.white_label_logo_url || data.logo_url,
                brand_color: data.white_label_primary_color || data.white_label_brand_color || data.brand_color || '#3B82F6'
            }
        });
    } catch (err) {
        console.error('[Partners] Update WL Config Error:', err.message);
        res.status(500).json({ error: 'Failed to update white label configuration' });
    }
});
// --- SuperAdmin Only Routes (Should ideally be moved, but kept here for legacy compatibility) ---
router.get('/admin/list', authenticateTenant, requireRole('SUPERADMIN'), async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('partners')
      .select('*, referrals(count), commissions(count)')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ partners: data });
  } catch (err) {
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── ADMIN: Approve / Suspend partner ────────────────────────────────────────
// PATCH /api/partners/admin/:id/status
router.patch('/admin/:id/status', authenticateTenant, requireRole('SUPERADMIN'), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'suspended', 'pending_approval'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const { data, error } = await supabase
      .from('partners')
      .update({ status })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await supabase.from('partner_audit_logs').insert({
      partner_id: req.params.id,
      action: `status_changed_to_${status}`,
      metadata: { by_admin: true },
    });

    res.json({ ok: true, partner: data });
  } catch (err) {
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── ADMIN: Approve payout ────────────────────────────────────────────────────
// PATCH /api/partners/admin/payouts/:id/approve
router.patch('/admin/payouts/:id/approve', authenticateTenant, requireRole('SUPERADMIN'), async (req, res) => {
  try {
    const { payoutReference } = req.body;

    const { data: payout, error } = await supabase
      .from('payouts')
      .update({ status: 'paid', paid_at: new Date().toISOString(), payout_reference: payoutReference })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    // Mark commissions as paid
    const { error: linkError } = await supabase
      .from('commissions')
      .update({ payout_id: payout.id })
      .eq('partner_id', payout.partner_id)
      .eq('status', 'approved')
      .is('payout_id', null);

    // 10 dic 2026 (A18): antes esto no chequeaba el error -- si este update
    // fallaba, el payout ya quedaba marcado 'paid' pero las commissions
    // seguían con payout_id null, así que la próxima aprobación de payout
    // las volvía a tomar (status='approved' AND payout_id IS NULL) y se
    // pagaban DE NUEVO al partner. No se revierte el payout acá (ya se le
    // pagó de verdad al partner) -- se avisa fuerte para que alguien
    // vincule las commissions a mano.
    if (linkError) {
      console.error(`🚨 [Partners] Payout ${payout.id} se marcó pagado pero NO se pudieron vincular las commissions (riesgo de doble pago): ${linkError.message}`);
      await supabase.from('partner_audit_logs').insert({
        partner_id: payout.partner_id,
        action: 'payout_commission_link_failed',
        metadata: { payout_id: payout.id, amount: payout.amount, reference: payoutReference, error: linkError.message },
      });
      return res.status(207).json({
        ok: true,
        partial: true,
        warning: 'El payout se marcó como pagado, pero no se pudieron vincular las comisiones -- revisar a mano antes de aprobar el próximo payout de este partner (riesgo de doble pago).',
        payout,
      });
    }

    await supabase.from('partner_audit_logs').insert({
      partner_id: payout.partner_id,
      action: 'payout_approved',
      metadata: { payout_id: payout.id, amount: payout.amount, reference: payoutReference },
    });

    res.json({ ok: true, payout });
  } catch (err) {
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── POST /api/partners/provision-tenant ─────────────────────────────────────
// 3 dic 2026: aprovisionamiento automático pedido por el dueño ("Opción B")
// para que una plataforma externa (primer caso: VibeCloud) cree un tenant +
// bot de ALEX IO para cada uno de SUS comercios en el momento del alta, sin
// que el comercio toque nada -- VibeCloud guarda el snippet devuelto directo
// en su `assistant_embed_json` (ver services/assistant_embed.py del lado de
// VibeCloud, que ya espera exactamente esta forma: {"src", "attrs"}).
//
// Auth: mismo patrón que /health/ready (healthRoutes.js) -- un secreto
// compartido por header, NO el JWT de partner (requirePartner arriba), porque
// quien llama acá es un sistema externo, no una persona logueada. Fail-closed
// en producción si falta la variable, igual que ADMIN_HEALTH_TOKEN.
//
// v1 deliberadamente simple: no hay tabla de idempotencia todavía -- si
// VibeCloud llama dos veces para el mismo comercio, se crean dos tenants
// distintos. Hasta que haga falta de verdad, es responsabilidad de quien
// llama no reintentar sin control (igual que el resto de este archivo no
// tenía ninguna defensa de reintento antes de este endpoint).
const crypto = require('crypto');
const { supabaseAdmin: supabaseAdminForProvisioning } = require('../services/supabaseClient');
const PLANS = require('../config/plans');

function requireProvisionToken(req, res, next) {
  const expected = process.env.PARTNER_PROVISION_TOKEN;
  if (expected) {
    const provided = req.headers['x-provision-token'];
    if (provided !== expected) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  } else if (process.env.NODE_ENV === 'production') {
    return res.status(503).json({ error: 'PARTNER_PROVISION_TOKEN no configurada' });
  } else {
    console.warn('⚠️ [Partners] PARTNER_PROVISION_TOKEN no configurada -- /provision-tenant sin protección (solo fuera de producción).');
  }
  next();
}

router.post('/provision-tenant', requireProvisionToken, async (req, res) => {
  if (!supabaseAdminForProvisioning) {
    return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
  }

  const { company_name, email, partner_slug, external_ref, plan } = req.body || {};
  if (!company_name || !email) {
    return res.status(400).json({ error: 'Faltan parámetros: company_name, email' });
  }

  try {
    // 1. Cuenta de ALEX IO para este comercio -- nunca inicia sesión
    // directamente acá, así que la contraseña es descartable.
    const randomPassword = crypto.randomBytes(24).toString('base64url');
    const { data: authData, error: authError } = await supabaseAdminForProvisioning.auth.admin.createUser({
      email,
      password: randomPassword,
      email_confirm: true,
      user_metadata: { role: 'TENANT', provisioned_by: partner_slug || 'vibecloud', external_ref: external_ref || null }
    });
    if (authError) {
      // Idempotencia: si el partner reintenta (timeout, doble clic, un alta
      // que se cortó después de crear el usuario pero antes de guardar el
      // embed del lado del partner), no hay que fallar duro -- hay que
      // devolver el mismo tenant/bot que ya existe para ese email.
      const yaRegistrado = /already.{0,20}registered/i.test(authError.message || '');
      if (yaRegistrado) {
        const { data: existingUser } = await supabaseAdminForProvisioning
          .from('users')
          .select('id')
          .eq('email', email)
          .maybeSingle();
        if (existingUser) {
          const { data: existingSession } = await supabaseAdminForProvisioning
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('tenant_id', existingUser.id)
            .eq('provider', 'webchat')
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (existingSession) {
            const widgetHostExistente = process.env.PUBLIC_WIDGET_HOST || 'https://alexio.online';
            const apiHostExistente = process.env.PUBLIC_API_HOST || 'https://whatsapp-fullstack-ylsx.onrender.com';
            return res.status(200).json({
              success: true,
              tenant_id: existingUser.id,
              instance_id: existingSession.instance_id,
              embed: {
                src: `${widgetHostExistente}/widget.js`,
                attrs: { 'data-tenant': existingUser.id, 'data-instance': existingSession.instance_id, 'data-api-url': apiHostExistente }
              }
            });
          }
        }
      }
      return res.status(400).json({ error: authError.message });
    }

    const tenantId = authData.user.id;

    // 29 dic 2026: antes el límite quedaba fijo en 1000 sin importar qué
    // `plan` mandara el partner -- ahora sale de config/plans.js (misma
    // fuente única que usa el resto de la facturación). Default a STARTER
    // si el plan no vino o no existe, igual que antes caía siempre en 1000
    // sin avisar.
    const resolvedPlan = PLANS.getPlan(plan) || PLANS.STARTER;

    const { error: insertUserError } = await supabaseAdminForProvisioning.from('users').upsert({
      id: tenantId,
      email,
      full_name: company_name,
      company_name,
      plan: resolvedPlan.id.toLowerCase(),
      subscription_status: 'active',
      monthly_message_limit: resolvedPlan.max_messages_monthly,
      monthly_messages_used: 0
    });
    if (insertUserError) {
      console.warn('[Partners] provision-tenant: error insertando en users:', insertUserError.message);
    }

    // 2. Un bot web por defecto -- mismo patrón de 3 inserts que
    // POST /api/saas/bots (leadsAndBroadcast.js), canal 'webchat' en vez de
    // 'baileys' porque esto es para el widget embebido en la tienda, no WhatsApp.
    const instanceId = 'v5_' + crypto.randomUUID();
    const { error: sessErr } = await supabaseAdminForProvisioning.from('whatsapp_sessions').insert({
      session_id: instanceId,
      instance_id: instanceId,
      key_type: 'metadata',
      key_id: 'status',
      value: '{}',
      tenant_id: tenantId,
      company_name,
      provider: 'webchat',
      status: 'pending',
      updated_at: new Date().toISOString()
    });
    if (sessErr) {
      console.error('[Partners] provision-tenant: error creando whatsapp_sessions:', sessErr.message);
      return res.status(500).json({ error: 'No se pudo crear el bot' });
    }

    try {
      await supabaseAdminForProvisioning.from('bot_configs').insert({
        instance_id: instanceId,
        tenant_id: tenantId,
        name: company_name,
        provider: 'webchat'
      });
    } catch (cfgErr) {
      console.warn('[Partners] provision-tenant: bot_configs insert falló (no crítico):', cfgErr.message);
    }

    try {
      await supabaseAdminForProvisioning.from('bots').insert({
        name: company_name,
        tenant_id: tenantId
      });
    } catch (botErr) {
      console.warn('[Partners] provision-tenant: bots insert falló (no crítico):', botErr.message);
    }

    await supabaseAdminForProvisioning.from('partner_audit_logs').insert({
      action: 'provision_tenant',
      metadata: { tenant_id: tenantId, instance_id: instanceId, company_name, partner_slug: partner_slug || 'vibecloud', external_ref: external_ref || null }
    }).then(null, (e) => console.warn('[Partners] provision-tenant: audit log falló (no crítico):', e.message));

    // Misma forma que espera services/assistant_embed.py del lado de
    // VibeCloud: {"src": enlace https, "attrs": {data-*: valor corto}}.
    // widgetHost solo decide de dónde se descarga el archivo widget.js (puede
    // ser el estático alexio.online, que sirve ese archivo bien). apiHost es
    // DISTINTO a propósito: alexio.online no tiene backend detrás de /api/*
    // (es un sitio estático con fallback de SPA que devuelve 200 vacío para
    // cualquier ruta), así que el widget.js necesita que se le pase
    // data-api-url explícito para que sus fetch() a /api/widget/message
    // vayan al backend real y no al estático.
    const widgetHost = process.env.PUBLIC_WIDGET_HOST || 'https://alexio.online';
    const apiHost = process.env.PUBLIC_API_HOST || 'https://whatsapp-fullstack-ylsx.onrender.com';
    res.status(201).json({
      success: true,
      tenant_id: tenantId,
      instance_id: instanceId,
      embed: {
        src: `${widgetHost}/widget.js`,
        attrs: { 'data-tenant': tenantId, 'data-instance': instanceId, 'data-api-url': apiHost }
      }
    });
  } catch (e) {
    console.error('[Partners] /provision-tenant error:', e.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /api/partners/checkout ─────────────────────────────────────────────
// 29 dic 2026, mismo "Opción B": el checkout propio de ALEX IO
// (billingRoutes.js POST /create-checkout-session) exige sesión logueada
// (authenticateTenant) -- pero un tenant creado acá en /provision-tenant
// nace con una contraseña descartable, nunca pensada para loguearse. Este
// endpoint permite cobrarle a un tenant_id ya existente sin sesión, mismo
// patrón de confianza que /provision-tenant (token compartido, no JWT). El
// comercio termina en la página de pago de dLocal, nunca en alexio.online.
// También sirve para cambiar de plan con pago real: volver a llamarlo con
// el mismo tenant_id y otro `plan` -- el webhook de dLocal
// (webhooks-billing.js activatePlan) activa el plan nuevo igual que en un
// alta, no hace falta nada especial para "upgrade pago".
router.post('/checkout', requireProvisionToken, async (req, res) => {
  if (!supabaseAdminForProvisioning) {
    return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
  }

  const { tenant_id, plan, country, document, email, name } = req.body || {};
  if (!tenant_id || !plan || !country || !document) {
    return res.status(400).json({ error: 'Faltan parámetros: tenant_id, plan, country, document' });
  }

  const resolvedPlan = PLANS.getPlan(plan);
  if (!resolvedPlan) {
    return res.status(400).json({ error: `Plan desconocido: ${plan}` });
  }

  try {
    const dlocalService = require('../services/dlocalService');
    if (!dlocalService.isEnabled()) return res.status(503).json({ error: 'dLocal no configurado' });

    const { data: userRow } = await supabaseAdminForProvisioning
      .from('users').select('email, company_name').eq('id', tenant_id).maybeSingle();
    if (!userRow) return res.status(404).json({ error: 'tenant_id no encontrado' });

    const payerName = name || userRow.company_name || (userRow.email || email || '').split('@')[0];
    const payment = await dlocalService.createPayment({
      plan: resolvedPlan.id.toLowerCase(),
      amount: resolvedPlan.price_monthly,
      country,
      tenantId: tenant_id,
      email: email || userRow.email,
      name: payerName,
      document,
    });

    res.json({ url: payment.redirectUrl, payment_id: payment.paymentId });
  } catch (e) {
    console.error('[Partners] /checkout error:', e.message);
    res.status(500).json({ error: 'Error creando el pago' });
  }
});

// ─── PATCH /api/partners/tenants/:tenant_id/plan ─────────────────────────────
// 29 dic 2026: cambia el plan de un tenant YA existente SIN pasar por pago
// -- pensado para cuando el partner ya resolvió el cobro o el cambio por su
// cuenta y solo necesita que ALEX IO refleje el plan/límite nuevos. Mismo
// modelo de confianza que /provision-tenant (el token compartido ya permite
// crear tenants libres y leer cualquier conversación de cualquier tenant_id
// -- esto no abre una puerta de confianza nueva, una más). A propósito NO
// toca subscription_status/subscription_ends_at/payment_provider -- eso es
// del ciclo de pago real (ver activatePlan en webhooks-billing.js), esto
// es solo el nivel/límite del plan.
router.patch('/tenants/:tenant_id/plan', requireProvisionToken, async (req, res) => {
  if (!supabaseAdminForProvisioning) {
    return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
  }

  const { tenant_id } = req.params;
  const { plan } = req.body || {};
  const resolvedPlan = PLANS.getPlan(plan);
  if (!resolvedPlan) {
    return res.status(400).json({ error: `Plan desconocido: ${plan}` });
  }

  const { data: existing } = await supabaseAdminForProvisioning
    .from('users').select('id').eq('id', tenant_id).maybeSingle();
  if (!existing) return res.status(404).json({ error: 'tenant_id no encontrado' });

  const { error } = await supabaseAdminForProvisioning.from('users').update({
    plan: resolvedPlan.id.toLowerCase(),
    monthly_message_limit: resolvedPlan.max_messages_monthly,
  }).eq('id', tenant_id);

  if (error) {
    console.error('[Partners] /tenants/:id/plan error:', error.message);
    return res.status(500).json({ error: 'No se pudo actualizar el plan' });
  }

  await supabaseAdminForProvisioning.from('partner_audit_logs').insert({
    action: 'partner_plan_update',
    metadata: { tenant_id, plan: resolvedPlan.id.toLowerCase() },
  }).then(null, (e) => console.warn('[Partners] plan update: audit log falló (no crítico):', e.message));

  res.json({ success: true, tenant_id, plan: resolvedPlan.id.toLowerCase(), monthly_message_limit: resolvedPlan.max_messages_monthly });
});

// ─── PARTNER API: Inbox nativo para cualquier plataforma externa ─────────────
// 4 dic 2026, a pedido del dueño ("una sola API de ALEX IO para todos"): en
// vez de que el comercio de un partner tenga que loguearse en el dashboard de
// ALEX IO (otra marca, otra contraseña) para ver sus chats, el partner puede
// construir su propia bandeja nativa llamando esta API con el mismo
// `x-provision-token` que ya usa /provision-tenant, pasando el `tenant_id`
// que ese endpoint le devolvió. Mismos datos y mismas tablas que usa el
// dashboard real (saas/conversationsMemoriesRoutes.js, leadsAndBroadcast.js,
// saas/messagingRoutes.js) -- no es un modelo de datos paralelo, solo una
// puerta de entrada distinta a los mismos datos, escopeada por tenant_id de
// la URL en vez de por sesión.
//
// v1 deliberadamente simple (mismo criterio que /provision-tenant arriba):
// cualquier caller con el token compartido puede pedir cualquier tenant_id,
// no solo los que él mismo provisionó -- no hay todavía una tabla que ligue
// tenant_id -> partner_slug para validar esa pertenencia. Mismo modelo de
// confianza que ya existe (el token ya permite crear tenants libremente);
// endurecer esto es una decisión aparte del dueño si hace falta más adelante.
const { activeSessions } = require('../services/whatsapp/whatsappRuntimeState');

// GET /api/partners/tenants/:tenant_id/conversations
router.get('/tenants/:tenant_id/conversations', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id } = req.params;
    const limit = Number(req.query.limit) || 50;
    const { data, error } = await supabase.rpc('get_conversations', {
      p_tenant_id: tenant_id,
      p_limit: limit
    });
    if (error) throw error;
    res.json({ conversations: data || [] });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/conversations error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// GET /api/partners/tenants/:tenant_id/messages?instance_id=&remote_jid=&limit=
router.get('/tenants/:tenant_id/messages', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id } = req.params;
    const { instance_id, remote_jid, limit = 50 } = req.query;

    let query = supabase
      .from('messages')
      .select('id, instance_id, tenant_id, remote_jid, direction, message_type, content, created_at')
      .eq('tenant_id', tenant_id)
      .order('created_at', { ascending: false })
      .limit(Number(limit));

    if (instance_id) query = query.eq('instance_id', instance_id);
    if (remote_jid) query = query.eq('remote_jid', remote_jid);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, messages: data || [] });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/messages error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// POST /api/partners/tenants/:tenant_id/messages/send  { instanceId, remoteJid, text }
// A diferencia de /api/saas/messages/send (LiveChat del dashboard), esta
// versión NO auto-traduce con IA (Gemini/OpenAI) -- v1 simple, texto plano
// tal cual lo manda el partner. Se puede agregar después si hace falta.
router.post('/tenants/:tenant_id/messages/send', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id } = req.params;
    const { instanceId, remoteJid, text } = req.body || {};
    if (!instanceId || !remoteJid || !text) {
      return res.status(400).json({ error: 'Faltan parámetros: instanceId, remoteJid, text' });
    }

    // Confirma que ese instance_id realmente pertenece al tenant_id pedido
    // -- sin esto, cualquier instanceId adivinado mandaría mensajes como
    // si fueran de otro tenant.
    const { data: session } = await supabase
      .from('whatsapp_sessions')
      .select('instance_id')
      .eq('instance_id', instanceId)
      .eq('tenant_id', tenant_id)
      .maybeSingle();
    if (!session) return res.status(404).json({ error: 'instanceId no pertenece a ese tenant_id' });

    const adapter = activeSessions.get(instanceId);
    if (!adapter) return res.status(404).json({ error: 'El bot no está en línea' });

    await adapter.sendMessage(remoteJid, text);

    await supabase.from('messages').insert({
      instance_id: instanceId,
      tenant_id,
      remote_jid: remoteJid,
      direction: 'OUTBOUND',
      message_type: 'text',
      content: text
    });

    res.json({ success: true, text });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/messages/send error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── PARTNER API: Alimentar el RAG (knowledge base) de un tenant ─────────────
// 5 dic 2026, mismo motivo que el inbox de arriba: subir documentos hoy
// requiere loguearse en el dashboard de ALEX IO (routes/saas/knowledgeRoutes.js,
// JWT vía req.tenant.id). Estas 3 rutas son ESA MISMA lógica (ragService.js:
// chunking + embeddings OpenAI + tabla document_chunks), solo que escopeada
// por tenant_id de la URL + el token compartido, igual que el resto de esta
// sección. v1 texto plano -- el partner extrae el texto de su lado (PDF,
// CMS, lo que sea) y lo manda ya como string; no hay upload de archivo acá.
const ragService = require('../services/ragService');

// GET /api/partners/tenants/:tenant_id/knowledge?instance_id=
router.get('/tenants/:tenant_id/knowledge', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id } = req.params;
    const { instance_id } = req.query;
    if (!instance_id) return res.status(400).json({ error: 'Falta el parámetro instance_id' });

    const docs = await ragService.listDocuments(tenant_id, instance_id);
    res.json({ success: true, documents: docs });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/knowledge GET error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// POST /api/partners/tenants/:tenant_id/knowledge  { instanceId, documentName, text }
router.post('/tenants/:tenant_id/knowledge', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id } = req.params;
    const { instanceId, documentName, text } = req.body || {};
    if (!instanceId || !documentName || !text) {
      return res.status(400).json({ error: 'Faltan parámetros: instanceId, documentName, text' });
    }

    // Mismo chequeo de pertenencia que /messages/send -- evita que un
    // instanceId adivinado le mezcle documentos a otro tenant.
    const { data: session } = await supabase
      .from('whatsapp_sessions')
      .select('instance_id')
      .eq('instance_id', instanceId)
      .eq('tenant_id', tenant_id)
      .maybeSingle();
    if (!session) return res.status(404).json({ error: 'instanceId no pertenece a ese tenant_id' });

    const result = await ragService.ingestDocument(tenant_id, instanceId, documentName, text);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/knowledge POST error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// DELETE /api/partners/tenants/:tenant_id/knowledge/:documentName?instance_id=
router.delete('/tenants/:tenant_id/knowledge/:documentName', requireProvisionToken, async (req, res) => {
  try {
    const { tenant_id, documentName } = req.params;
    const { instance_id } = req.query;
    if (!instance_id) return res.status(400).json({ error: 'Falta el parámetro instance_id' });

    const ok = await ragService.deleteDocument(tenant_id, instance_id, documentName);
    if (!ok) return res.status(500).json({ error: 'No se pudo eliminar el documento' });
    res.json({ success: true });
  } catch (err) {
    console.error('[Partners] tenants/:tenant_id/knowledge DELETE error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

module.exports = router;
