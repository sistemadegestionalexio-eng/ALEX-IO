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
const paypalService = require('../services/paypalService');
const PLANS = require('../config/plans');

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

// 1 sep 2026: los 3 planes ahora salen de config/plans.js (única fuente
// real de precio/límite en todo el proyecto -- ver CLAUDE.md). Antes solo
// 'pro' tenía Price ID de Stripe acá; ya no hace falta -- el checkout de
// Stripe arma el precio en el momento con price_data (ver más abajo), sin
// depender de que existan 3 Price IDs precreados en el dashboard.
const STRIPE_ADDON_PRICES = {
    webchat_addon: process.env.STRIPE_WEBCHAT_PRICE_ID,
};

const PLAN_CONFIG = [
    { key: 'starter',    name: 'Starter',    limit: PLANS.STARTER.max_messages_monthly,    price_usd: PLANS.STARTER.price_monthly,    price_ars: PLANS.STARTER.price_ars,    description: 'Ideal para pequeños negocios que quieren automatizar su atención.' },
    { key: 'pro',        name: 'Pro',        limit: PLANS.PRO.max_messages_monthly,        price_usd: PLANS.PRO.price_monthly,        price_ars: PLANS.PRO.price_ars,        popular: true, description: 'La máquina de ventas completa con IA profunda y RAG.' },
    { key: 'enterprise', name: 'Enterprise', limit: PLANS.ENTERPRISE.max_messages_monthly, price_usd: PLANS.ENTERPRISE.price_monthly, price_ars: PLANS.ENTERPRISE.price_ars, description: 'Solución premium para agencias y grandes empresas.' }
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
            .select('plan, campaign_credits_balance, monthly_message_limit, monthly_messages_used, webchat_enabled, subscription_status, subscription_ends_at, last_payment_at, payment_provider, whatsapp_overage_balance_usd, whatsapp_official_messages_used')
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
        const messageLimit = user?.monthly_message_limit || 3000;
        const usagePct = messageLimit ? Math.round(((user?.monthly_messages_used || 0) / messageLimit) * 100) : 0;

        res.json({
            plan:             user?.plan || 'starter',
            message_limit:    messageLimit,
            messages_used:    user?.monthly_messages_used || 0,
            campaign_credits: user?.campaign_credits_balance || 0,
            whatsapp_overage_balance_usd: Number(user?.whatsapp_overage_balance_usd || 0),
            whatsapp_official_messages_used: user?.whatsapp_official_messages_used || 0,
            whatsapp_official_free_limit: 1000,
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
        const { plan, provider, document, country } = req.body;
        const tenantId = req.tenant.id;

        const isAddon  = plan === 'webchat_addon';
        const realPlan = isAddon ? null : PLANS.getPlan(plan);

        if (!isAddon && !realPlan) {
            return res.status(400).json({ error: 'Plan no soportado para auto-checkout' });
        }

        const redirectBase = FRONTEND_URL || 'https://app.alexio.online';
        const type = isAddon ? 'addon_webchat' : 'subscription';

        if (provider === 'stripe') {
            const stripe = getStripe();

            if (isAddon) {
                if (!STRIPE_ADDON_PRICES[plan]) {
                    return res.status(400).json({ error: `Price ID para "${plan}" no configurado. Agregá STRIPE_WEBCHAT_PRICE_ID en Render.` });
                }
                const session = await stripe.checkout.sessions.create({
                    payment_method_types: ['card'],
                    line_items: [{ price: STRIPE_ADDON_PRICES[plan], quantity: 1 }],
                    mode: 'subscription',
                    success_url: `${redirectBase}/dashboard?billing=success`,
                    cancel_url:  `${redirectBase}/dashboard?billing=cancel`,
                    client_reference_id: tenantId,
                    metadata: { tenant_id: tenantId, user_id: tenantId, plan, type }
                });
                return res.json({ url: session.url });
            }

            // 1 sep 2026: precio armado en el momento con price_data en vez de
            // depender de 3 Price IDs precreados en el dashboard de Stripe --
            // mismo patrón que ya usa /buy-credits en este mismo archivo.
            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{
                    price_data: {
                        currency: 'usd',
                        product_data: { name: `ALEX IO - Plan ${realPlan.name}` },
                        unit_amount: realPlan.price_monthly * 100,
                        recurring: { interval: 'month' }
                    },
                    quantity: 1,
                }],
                mode: 'subscription',
                success_url: `${redirectBase}/dashboard?billing=success`,
                cancel_url:  `${redirectBase}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: { tenant_id: tenantId, user_id: tenantId, plan, type }
            });
            return res.json({ url: session.url });

        } else if (provider === 'mercadopago') {
            if (!MP_ACCESS_TOKEN) return res.status(400).json({ error: 'MercadoPago no configurado' });
            const amountUsd = isAddon ? 19 : realPlan.price_monthly;
            const mpRes = await axios.post('https://api.mercadopago.com/preapproval_plan', {
                reason: `Suscripción ALEX IO - ${plan.toUpperCase()}`,
                auto_recurring: {
                    frequency: 1,
                    frequency_type: 'months',
                    transaction_amount: amountUsd,
                    currency_id: 'USD'
                },
                back_url: `${redirectBase}/dashboard?billing=success`
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
                timeout: 10_000
            });
            return res.json({ url: mpRes.data.init_point });

        } else if (provider === 'paypal') {
            if (!paypalService.isEnabled()) return res.status(400).json({ error: 'PayPal no configurado' });
            const amountUsd = isAddon ? 19 : realPlan.price_monthly;
            const order = await paypalService.createOrder({ plan, amount: amountUsd, tenantId });
            if (!order.approveUrl) return res.status(500).json({ error: 'PayPal no devolvió un link de aprobación' });
            return res.json({ url: order.approveUrl });

        } else if (provider === 'dlocal') {
            const dlocalService = require('../services/dlocalService');
            if (!dlocalService.isEnabled()) return res.status(400).json({ error: 'dLocal no configurado' });
            if (!document || !country) {
                return res.status(400).json({ error: 'Para pagar con dLocal hace falta documento y país.' });
            }
            const amountUsd = isAddon ? 19 : realPlan.price_monthly;
            // El payer necesita un nombre -- se reusa company_name (ya
            // cargado en el alta del tenant) o, si falta, la parte local
            // del email, para no agregar un campo nuevo al formulario.
            const { data: userRow } = await supabaseAdmin.from('users').select('company_name').eq('id', tenantId).single();
            const payerName = userRow?.company_name || req.tenant.email.split('@')[0];
            try {
                const payment = await dlocalService.createPayment({
                    plan, amount: amountUsd, country, tenantId,
                    email: req.tenant.email, name: payerName, document,
                });
                return res.json({ url: payment.redirectUrl, payment_id: payment.paymentId });
            } catch (dlErr) {
                console.error('dLocal checkout error:', dlErr.message);
                return res.status(500).json({ error: safeMsg(dlErr, 'Error creando el pago con dLocal') });
            }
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

        // 2 sep 2026: 'closer_pass' es el pase de campaña de $19 del "Plan
        // Closer" (sección 128, CLAUDE.md) -- un pago único y flat, no
        // créditos por lead como el resto de este endpoint. Mismo checkout,
        // distinto `type`/`amount`/producto -- el webhook de cada proveedor
        // decide qué acreditar según `metadata.type`.
        const isCloserPass = credits === 'closer_pass';
        // 20 oct 2026: 'whatsapp_overage_topup' recarga
        // whatsapp_overage_balance_usd (ver sql/65_WHATSAPP_OVERAGE_BILLING.sql)
        // -- paquete fijo de $10 de saldo por $10 (sin margen extra acá, el
        // margen ya está en la tarifa por mensaje de whatsappOverageRates.js).
        // No se wirea MercadoPago para este paquete a propósito (el dueño
        // decidió no reactivar ese proveedor, sección "MercadoPago oculto").
        const isWhatsappOverageTopup = credits === 'whatsapp_overage_topup';
        if (!isCloserPass && !isWhatsappOverageTopup && credits !== 1000) {
            return res.status(400).json({ error: 'Solo se pueden comprar paquetes de 1000 créditos, un pase de campaña Closer, o una recarga de saldo de WhatsApp oficial' });
        }
        if (isWhatsappOverageTopup && provider === 'mercadopago') {
            return res.status(400).json({ error: 'Provider no soportado para este paquete' });
        }

        const redirectBase = FRONTEND_URL || 'https://app.alexio.online';
        const amountUsd  = isCloserPass ? 19 : (isWhatsappOverageTopup ? 10 : 49);
        const productName = isCloserPass
            ? 'Pase de Campaña ALEX IO (Closer)'
            : isWhatsappOverageTopup
                ? 'Recarga de saldo WhatsApp Oficial ALEX IO'
                : '1,000 Créditos de Campaña ALEX IO';
        const type = isCloserPass ? 'closer_campaign_pass' : (isWhatsappOverageTopup ? 'whatsapp_overage_topup' : 'campaign_credits');
        const metadataCredits = isCloserPass ? 'closer_pass' : (isWhatsappOverageTopup ? 'whatsapp_overage_topup' : '1000');

        if (provider === 'stripe') {
            const stripe = getStripe();
            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{
                    price_data: {
                        currency: 'usd',
                        product_data: { name: productName },
                        unit_amount: amountUsd * 100,
                    },
                    quantity: 1,
                }],
                mode: 'payment',
                success_url: `${redirectBase}/dashboard?billing=success`,
                cancel_url:  `${redirectBase}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: { tenant_id: tenantId, user_id: tenantId, type, credits: metadataCredits }
            });
            return res.json({ url: session.url });

        } else if (provider === 'mercadopago') {
            if (!MP_ACCESS_TOKEN) return res.status(400).json({ error: 'MercadoPago no configurado' });
            const mpRes = await axios.post('https://api.mercadopago.com/checkout/preferences', {
                items: [{ title: productName, quantity: 1, unit_price: amountUsd, currency_id: 'USD' }],
                back_urls: {
                    success: `${redirectBase}/dashboard?billing=success`,
                    failure: `${redirectBase}/dashboard?billing=cancel`,
                    pending: `${redirectBase}/dashboard?billing=pending`
                },
                auto_return: 'approved',
                metadata: { tenant_id: tenantId, user_id: tenantId, type, credits: metadataCredits }
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
                timeout: 10_000
            });
            return res.json({ url: mpRes.data.init_point });

        } else if (provider === 'paypal') {
            if (!paypalService.isEnabled()) return res.status(400).json({ error: 'PayPal no configurado' });
            // paypalService.createOrder() guarda { plan, tenantId } en
            // custom_id -- reusamos el campo `plan` para llevar el `type`
            // real (webhooks-billing.js's handler de PayPal lo desarma).
            const order = await paypalService.createOrder({ plan: type, amount: amountUsd, tenantId });
            if (!order.approveUrl) return res.status(500).json({ error: 'PayPal no devolvió un link de aprobación' });
            return res.json({ url: order.approveUrl });
        }

        return res.status(400).json({ error: 'Provider no soportado' });
    } catch (err) {
        console.error('Buy credits error:', err.message);
        res.status(500).json({ error: safeMsg(err, 'Error procesando compra') });
    }
});

module.exports = router;
