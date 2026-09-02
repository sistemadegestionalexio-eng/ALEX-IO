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

// ─── PROTECTED ROUTES (AGENCY ONLY) ───────────────────────────────────────────
//
// 1 sep 2026 (informe Partners/White Label): se sacó `GET /branding/:slug`
// de acá -- confirmado sin ningún caller real en el frontend (`Login.jsx`
// usa `GET /api/saas/white-label-config` en routes/whiteLabelPublic.js,
// que ya cubre esto mismo con caché Redis y mejor resolución por JWT o
// dominio). Era código muerto real, no una ruta pública en uso.

// POST /api/agency/settings
// Update agency branding settings -- ahora usa el mismo helper que
// POST /api/partners/white-label-config, así una agencia type='agency'
// que carga su propio dominio también obtiene el SSL automático vía
// Cloudflare, en vez de quedarse sin certificado en silencio.
router.post('/settings', requireAgency, async (req, res) => {
  try {
    const { updatePartnerBranding } = require('../services/partnerBrandingService');
    const data = await updatePartnerBranding(req.partner.id, req.body);
    res.json({ success: true, settings: data });
  } catch (err) {
    console.error('Agency settings update error:', err.message);
    res.status(500).json({ error: safeError(err) });
  }
});

// GET /api/agency/clients
// Fetch all clients (tenants) managed by this agency and their bot status
//
// 1 sep 2026: consultaba la tabla `tenants` -- existe pero está vacía y sin
// uso real en ningún flujo del proyecto (confirmado contra la base real:
// 0 filas), así que esto siempre devolvía "Desconocido"/"Free" para
// clientes reales. La fuente de verdad real de qué tenant maneja qué
// agencia es `users.managed_by_partner_id` (mismo campo que ya usa
// correctamente GET /api/partners/dashboard's subTenants) -- se corrige acá
// para leer de ahí en vez de la tabla fantasma, ya no depende de `referrals`
// (un tenant puede estar linkeado a una agencia sin pasar por el flujo de
// afiliado/referido).
router.get('/clients', requireAgency, async (req, res) => {
  try {
    const { data: tenants, error: tErr } = await supabase
      .from('users')
      .select('id, full_name, company_name, email, plan, subscription_status, created_at')
      .eq('managed_by_partner_id', req.partner.id);

    if (tErr) throw tErr;
    if (!tenants || tenants.length === 0) {
      return res.json({ success: true, clients: [] });
    }

    const tenantIds = tenants.map(t => t.id);

    // Nota: seleccionaba `last_seen`, columna que no existe en
    // whatsapp_sessions (confirmado contra la base real) -- tiraba un
    // 500 real cada vez que este endpoint se llamaba con al menos un
    // tenant linkeado. El campo real de "última actividad" de esta
    // tabla es `updated_at`.
    const { data: sessions, error: sErr } = await supabase
      .from('whatsapp_sessions')
      .select('instance_id, tenant_id, status, updated_at, company_name')
      .in('tenant_id', tenantIds);

    if (sErr) throw sErr;

    const clients = tenants.map(t => {
      const tenantSessions = sessions?.filter(s => s.tenant_id === t.id) || [];

      return {
        tenantId: t.id,
        status: t.subscription_status,
        joinedAt: t.created_at,
        name: t.company_name || t.full_name || 'Desconocido',
        email: t.email || '',
        plan: t.plan || 'Free',
        bots: tenantSessions.map(s => ({
          instanceId: s.instance_id,
          status: s.status,
          botName: s.company_name,
          lastSeen: s.updated_at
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
