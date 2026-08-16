/**
 * billingRoutes.js — Billing API para ALEX IO v5
 *
 * FIXES v2:
 * - Stripe lazy init — no crashea si STRIPE_SECRET_KEY no está configurada
 * - FRONTEND_URL sin fallback a localhost
 * - Endpoint /api/billing/plans agregado
 * - MercadoPago con timeout
 * - Error handler no expone stack en producción
 */

const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const { authenticateTenant, requireTenantOwner } = require('../middleware/auth');
const { supabaseAdmin }      = require('../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => isProd ? fallback : (e.message || fallback);

// ── Lazy Stripe init — never crashes on boot ──────────────────────────────────
let _stripe = null;
const getStripe = () => {
    if (_stripe) return _stripe;
    if (!process.env.STRIPE_SECRET_KEY) {
        throw new Error('STRIPE_SECRET_KEY no configurado. Configuralo en Render → Environment.');
    }
    _stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    return _stripe;
};

// ── Config ────────────────────────────────────────────────────────────────────
const MP_ACCESS_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN;
const FRONTEND_URL    = process.env.FRONTEND_URL || process.env.ALLOWED_ORIGINS?.split(',')[0];

if (!FRONTEND_URL && isProd) {
    console.warn('⚠️ [Billing] FRONTEND_URL no configurada. Los redirects de Stripe pueden fallar.');
}

const PLAN_PRICES = {
    pro:          process.env.STRIPE_PRO_PRICE_ID,
    webchat_addon: process.env.STRIPE_WEBCHAT_PRICE_ID
};

const PLAN_CONFIG = [
    { key: 'starter',    name: 'Starter',    limit: 1500,  price_usd: 39,  price_ars: 39000,  description: 'Ideal para pequeños negocios que quieren automatizar su atención.' },
    { key: 'pro',        name: 'Pro',        limit: 15000, price_usd: 147, price_ars: 147000, popular: true, description: 'La máquina de ventas completa con IA profunda y RAG.' },
    { key: 'enterprise', name: 'Enterprise', limit: 40000, price_usd: 297, price_ars: 297000, description: 'Solución premium para agencias y grandes empresas.' }
];

// ── GET /api/billing/status ───────────────────────────────────────────────────
router.get('/status', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;

        // 22 julio 2026: req.tenant.id para SUPERADMIN es el literal
        // 'tenant_superadmin' (ver middleware/auth.js), no un UUID real de
        // `users` -- la query de abajo fallaba en silencio (supabase-js no
        // tira excepción, solo deja `user` en null) y esto devolvía
        // `plan: 'starter'` por default, dejando a cualquier panel que
        // dependa de este endpoint (ej. MetaConnect.jsx) creyendo que el
        // SuperAdmin no tiene plan Enterprise. Mismo criterio que ya usa
        // planResolver.js: SUPERADMIN siempre es ENTERPRISE, sin consultar
        // una fila que no existe.
        if (req.tenant.role === 'SUPERADMIN') {
            return res.json({
                plan: 'enterprise',
                message_limit: null,
                messages_used: 0,
                campaign_credits: 0,
                webchat_enabled: true,
                subscription_status: 'active',
                subscription_ends_at: null,
                last_payment_at: null,
                payment_provider: null,
                subscription: null,
                recent_payments: [],
                // 23 julio 2026: BillingTab.jsx (el componente real montado en
                // SaasDashboard/WhiteLabelDashboard) lee subscription_ends/
                // days_left/usage_pct — campos que solo existía en la versión
                // shadowed de routes/billing-portal.js (mismo mount /api/billing,
                // pero registrado después, así que nunca corría). En vez de
                // reordenar los mounts (billing-portal.js's /status no tiene
                // webchat_enabled/webchat_config, que WebBotConnect.jsx sí
                // necesita del handler que gana hoy), se agregan acá los 3
                // campos que le faltaban a este handler.
                subscription_ends: null,
                days_left: null,
                usage_pct: 0
            });
        }

        const { data: user } = await supabaseAdmin
            .from('users')
            .select('plan, campaign_credits_balance, monthly_message_limit, monthly_messages_used, webchat_enabled, subscription_status, subscription_ends_at, last_payment_at, payment_provider')
            .eq('id', tenantId)
            .single();

        const { data: sub } = await supabaseAdmin
            .from('subscriptions')
            .select('*')
            .eq('tenant_id', tenantId)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

        const { data: payments } = await supabaseAdmin
            .from('payments')
            .select('id, provider, type, amount_usd, credits_added, plan_activated, status, created_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false })
            .limit(5);

        // 23 julio 2026: subscription_ends/days_left/usage_pct -- BillingTab.jsx
        // (el componente real montado en SaasDashboard/WhiteLabelDashboard) los
        // lee para mostrar "X días restantes" y la barra de uso. Antes solo
        // existían en la versión de este mismo endpoint en routes/billing-portal.js,
        // que queda shadowed porque este router se monta primero -- ver nota
        // en la rama SUPERADMIN de arriba.
        const endsAt = user?.subscription_ends_at ? new Date(user.subscription_ends_at) : null;
        const daysLeft = endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 86_400_000)) : null;
        const messageLimit = user?.monthly_message_limit || 1500;
        const usagePct = messageLimit ? Math.round(((user?.monthly_messages_used || 0) / messageLimit) * 100) : 0;

        res.json({
            plan:             user?.plan || 'starter',
            message_limit:    messageLimit,
            messages_used:    user?.monthly_messages_used || 0,
            campaign_credits: user?.campaign_credits_balance || 0,
            webchat_enabled:  user?.webchat_enabled || false,
            subscription_status: user?.subscription_status || 'active',
            subscription_ends_at: user?.subscription_ends_at || null,
            subscription_ends: user?.subscription_ends_at || null,
            days_left: daysLeft,
            usage_pct: usagePct,
            last_payment_at:  user?.last_payment_at || null,
            payment_provider: user?.payment_provider || null,
            subscription:     sub || null,
            recent_payments:  payments || []
        });
    } catch (err) {
        console.error('Error fetching billing status:', err.message);
        res.status(500).json({ error: safeMsg(err, 'Error obteniendo estado de facturación') });
    }
});

// ── GET /api/billing/plans ────────────────────────────────────────────────────
router.get('/plans', async (req, res) => {
    res.json({ plans: PLAN_CONFIG });
});

// ── POST /api/billing/create-checkout-session ─────────────────────────────────
// requireTenantOwner: un miembro de equipo invitado (multi-usuario por
// tenant, ver CLAUDE.md) nunca debe poder cambiar de plan.
router.post('/create-checkout-session', authenticateTenant, requireTenantOwner, async (req, res) => {
    try {
        const { plan, provider } = req.body;
        const tenantId = req.tenant.id;

        if (!['pro', 'webchat_addon'].includes(plan)) {
            return res.status(400).json({ error: 'Plan no soportado para auto-checkout' });
        }

        const redirectBase = FRONTEND_URL || 'https://app.alexio.online';
        const isAddon = plan === 'webchat_addon';
        const type    = isAddon ? 'addon_webchat' : 'subscription';

        if (provider === 'stripe') {
            const stripe = getStripe();
            if (!PLAN_PRICES[plan]) {
                return res.status(400).json({ error: `Price ID para plan "${plan}" no configurado. Agregá STRIPE_PRO_PRICE_ID en Render.` });
            }
            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{ price: PLAN_PRICES[plan], quantity: 1 }],
                mode: 'subscription',
                success_url: `${redirectBase}/dashboard?billing=success`,
                cancel_url:  `${redirectBase}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: { tenant_id: tenantId, user_id: tenantId, plan, type }
            });
            return res.json({ url: session.url });

        } else if (provider === 'mercadopago') {
            if (!MP_ACCESS_TOKEN) return res.status(400).json({ error: 'MercadoPago no configurado' });
            const mpRes = await axios.post('https://api.mercadopago.com/preapproval_plan', {
                reason: `Suscripción ALEX IO - ${plan.toUpperCase()}`,
                auto_recurring: {
                    frequency: 1,
                    frequency_type: 'months',
                    transaction_amount: plan === 'pro' ? 147 : 49,
                    currency_id: 'USD'
                },
                back_url: `${redirectBase}/dashboard?billing=success`
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
                timeout: 10_000
            });
            return res.json({ url: mpRes.data.init_point });
        }

        return res.status(400).json({ error: 'Provider no soportado' });
    } catch (err) {
        console.error('Checkout error:', err.message);
        res.status(500).json({ error: safeMsg(err, 'Error creando sesión de pago') });
    }
});

// ── POST /api/billing/buy-credits ─────────────────────────────────────────────
// requireTenantOwner: mismo criterio que create-checkout-session -- un
// miembro invitado no debe poder gastar dinero de la cuenta.
router.post('/buy-credits', authenticateTenant, requireTenantOwner, async (req, res) => {
    try {
        const { credits, provider } = req.body;
        const tenantId = req.tenant.id;

        if (credits !== 1000) return res.status(400).json({ error: 'Solo se pueden comprar paquetes de 1000 créditos' });

        const redirectBase = FRONTEND_URL || 'https://app.alexio.online';
        const amountUsd = 49;

        if (provider === 'stripe') {
            const stripe = getStripe();
            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{
                    price_data: {
                        currency: 'usd',
                        product_data: { name: '1,000 Créditos de Campaña ALEX IO' },
                        unit_amount: amountUsd * 100,
                    },
                    quantity: 1,
                }],
                mode: 'payment',
                success_url: `${redirectBase}/dashboard?billing=success`,
                cancel_url:  `${redirectBase}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: { tenant_id: tenantId, user_id: tenantId, type: 'campaign_credits', credits: '1000' }
            });
            return res.json({ url: session.url });

        } else if (provider === 'mercadopago') {
            if (!MP_ACCESS_TOKEN) return res.status(400).json({ error: 'MercadoPago no configurado' });
            const mpRes = await axios.post('https://api.mercadopago.com/checkout/preferences', {
                items: [{ title: '1,000 Créditos de Campaña ALEX IO', quantity: 1, unit_price: amountUsd, currency_id: 'USD' }],
                back_urls: {
                    success: `${redirectBase}/dashboard?billing=success`,
                    failure: `${redirectBase}/dashboard?billing=cancel`,
                    pending: `${redirectBase}/dashboard?billing=pending`
                },
                auto_return: 'approved',
                metadata: { tenant_id: tenantId, user_id: tenantId, type: 'campaign_credits', credits: '1000' }
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
                timeout: 10_000
            });
            return res.json({ url: mpRes.data.init_point });
        }

        return res.status(400).json({ error: 'Provider no soportado' });
    } catch (err) {
        console.error('Buy credits error:', err.message);
        res.status(500).json({ error: safeMsg(err, 'Error procesando compra') });
    }
});

module.exports = router;
