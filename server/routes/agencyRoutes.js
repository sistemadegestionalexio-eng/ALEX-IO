'use strict';
/**
 * ALEX IO — White Label Agency API Routes
 * Endpoints for agencies to manage their clients and branding.
 */

const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): mismo patrón
// ya corregido en el resto de las rutas.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ─── AUTH MIDDLEWARE ──────────────────────────────────────────────────────────
async function requireAgency(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });

  const token = auth.split(' ')[1];

  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user) return res.status(401).json({ error: 'Invalid token' });

  const { data: partner } = await supabase
    .from('partners')
    .select('*')
    .eq('user_id', user.id)
    .single();

  if (!partner) return res.status(403).json({ error: 'Not a registered partner' });
  if (partner.type !== 'reseller' && partner.type !== 'agency') {
      return res.status(403).json({ error: 'Partner is not a reseller or agency' });
  }

  req.partner = partner;
  req.user = user;
  next();
}

// ─── PUBLIC ROUTES ────────────────────────────────────────────────────────────

// GET /api/agency/branding/:slug
// Public endpoint used by the Login/App shell to fetch agency branding by domain or slug
router.get('/branding/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    
    // Attempt to match by custom_domain first, then fallback to referral_slug
    const { data: partner, error } = await supabase
      .from('partners')
      .select('company_name, logo_url, brand_color, custom_domain, referral_slug')
      .or(`custom_domain.eq.${slug},referral_slug.eq.${slug}`)
      .limit(1)
      .single();

    if (error || !partner) {
      return res.json({ success: true, isWhiteLabel: false }); // Fallback to default ALEX IO
    }

    res.json({
      success: true,
      isWhiteLabel: true,
      branding: {
        companyName: partner.company_name,
        logoUrl: partner.logo_url,
        brandColor: partner.brand_color,
        customDomain: partner.custom_domain,
        slug: partner.referral_slug
      }
    });
  } catch (err) {
    console.error('Branding fetch error:', err.message);
    res.status(500).json({ error: safeError(err) });
  }
});

// ─── PROTECTED ROUTES (AGENCY ONLY) ───────────────────────────────────────────

// POST /api/agency/settings
// Update agency branding settings
router.post('/settings', requireAgency, async (req, res) => {
  try {
    const { logo_url, brand_color, custom_domain } = req.body;
    
    // In a real prod environment we'd validate custom_domain format and uniqueness.
    const { data, error } = await supabase
      .from('partners')
      .update({
        logo_url,
        white_label_logo_url: logo_url,
        brand_color,
        white_label_brand_color: brand_color,
        white_label_primary_color: brand_color,
        custom_domain: custom_domain || null,
        updated_at: new Date().toISOString()
      })
      .eq('id', req.partner.id)
      .select()
      .single();

    if (error) throw error;

    res.json({ success: true, settings: data });
  } catch (err) {
    console.error('Agency settings update error:', err.message);
    res.status(500).json({ error: safeError(err) });
  }
});

// GET /api/agency/clients
// Fetch all clients (tenants) managed by this agency and their bot status
router.get('/clients', requireAgency, async (req, res) => {
  try {
    // 1. Get all referrals for this agency
    const { data: referrals, error: refError } = await supabase
      .from('referrals')
      .select('tenant_id, referred_user_id, conversion_status, created_at')
      .eq('partner_id', req.partner.id);

    if (refError) throw refError;
    if (!referrals || referrals.length === 0) {
      return res.json({ success: true, clients: [] });
    }

    const tenantIds = referrals.map(r => r.tenant_id);

    // 2. Fetch tenant details
    const { data: tenants, error: tErr } = await supabase
      .from('tenants')
      .select('*')
      .in('tenant_id', tenantIds);
      
    if (tErr) throw tErr;

    // 3. Fetch bots (whatsapp_sessions) for these tenants
    const { data: sessions, error: sErr } = await supabase
      .from('whatsapp_sessions')
      .select('instance_id, tenant_id, status, last_seen, company_name')
      .in('tenant_id', tenantIds);

    if (sErr) throw sErr;

    // 4. Combine data
    const clients = referrals.map(ref => {
      const tenantInfo = tenants?.find(t => t.tenant_id === ref.tenant_id) || {};
      const tenantSessions = sessions?.filter(s => s.tenant_id === ref.tenant_id) || [];
      
      return {
        tenantId: ref.tenant_id,
        status: ref.conversion_status,
        joinedAt: ref.created_at,
        name: tenantInfo.nombre || 'Desconocido',
        email: tenantInfo.email || '',
        plan: tenantInfo.plan || 'Free',
        bots: tenantSessions.map(s => ({
          instanceId: s.instance_id,
          status: s.status,
          botName: s.company_name,
          lastSeen: s.last_seen
        }))
      };
    });

    res.json({ success: true, clients });
  } catch (err) {
    console.error('Agency clients fetch error:', err.message);
    res.status(500).json({ error: safeError(err) });
  }
});

module.exports = router;
