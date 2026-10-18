/**
 * server/routes/billing-portal.js
 *
 * Authenticated billing endpoints for the SaaS frontend.
 * All routes require authenticateTenant middleware (mounted in index.js).
 *
 * GET  /api/billing/plans           → list plans with USD/ARS prices
 * GET  /api/billing/status          → current plan, usage, days remaining
 * POST /api/billing/create-checkout → create payment session (Stripe/MP/PayPal)
 */

'use strict';

const express  = require('express');
const router   = express.Router();
const { createClient } = require('@supabase/supabase-js');
const { requireTenantOwner } = require('../middleware/auth');

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
);

// Stripe removed as per user request

// ── Plan config ───────────────────────────────────────────────────────────────
const PLAN_CONFIG = {
    free:       { limit: 500,    price_usd: 0,   price_ars: 0,      name: 'Free'       },
    starter:    { limit: 1500,   price_usd: 39,  price_ars: 39000,  name: 'Starter'    },
    pro:        { limit: 15000,  price_usd: 147, price_ars: 147000, name: 'Pro'        },
    enterprise: { limit: 40000,  price_usd: 297, price_ars: 297000, name: 'Enterprise' },
};

// AstroPay config
const ASTROPAY_CLIENT_ID = process.env.ASTROPAY_CLIENT_ID || null;
const ASTROPAY_CLIENT_SECRET = process.env.ASTROPAY_CLIENT_SECRET || null;

// ── PayPal base URL ───────────────────────────────────────────────────────────
function paypalBase() {
    return process.env.PAYPAL_ENV === 'live'
        ? 'https://api.paypal.com'
        : 'https://api.sandbox.paypal.com';
}

function cleanEnvCred(raw) {
    return (raw || '').replace(/['"]/g, '').trim();
}

async function getPayPalAccessToken() {
    const clientId = cleanEnvCred(process.env.PAYPAL_CLIENT_ID);
    const secret    = cleanEnvCred(process.env.PAYPAL_CLIENT_SECRET);
    const creds = Buffer.from(`${clientId}:${secret}`).toString('base64');

    const res = await fetch(`${paypalBase()}/v1/oauth2/token`, {
        method:  'POST',
        headers: { Authorization: `Basic ${creds}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body:    'grant_type=client_credentials',
    });
    const json = await res.json();
    if (!res.ok || !json.access_token) {
        throw new Error(`PayPal OAuth token exchange failed (${res.status}): ${json.error_description || json.error || 'sin access_token'}`);
    }
    return json.access_token;
}

// ── Binance Pay helpers ───────────────────────────────────────────────────
// merchantTradeNo convention: ALEXIO_{tenantId}_{planKey}_{timestamp}
// This allows the webhook to reconstruct tenantId + plan without a DB lookup
function buildBinanceTradeNo(tenantId, planKey) {
    // Binance merchantTradeNo max length = 32 chars, must be unique
    // UUID is 36 chars — use first 8 chars of tenantId
    const shortId = tenantId.replace(/-/g, '').substring(0, 8);
    return `ALEXIO_${shortId}_${planKey}_${Date.now()}`;
}

async function createBinanceOrder({ tenantId, planKey, amount, currency = 'USDT', tradeNo, returnUrl, cancelUrl, webhookUrl }) {
    const crypto    = require('crypto');
    const BKEY      = process.env.BINANCE_API_KEY;
    const BSECRET   = process.env.BINANCE_API_SECRET;
    const timestamp = Date.now();
    const nonce     = crypto.randomBytes(16).toString('hex').toUpperCase();

    const body = JSON.stringify({
        env:             { terminalType: 'WEB' },
        merchantTradeNo: tradeNo,
        orderAmount:     amount,
        currency,
        description:     `ALEX IO Plan`,
        goodsDetails: [{
            goodsType:     '02',     // virtual goods
            goodsCategory: 'Z000',
            referenceGoodsId: planKey,
            goodsName:     `ALEX IO ${planKey}`,
            goodsUnitAmount: { currency, amount: String(amount) },
        }],
        returnUrl,
        cancelUrl,
        webhookUrl,
    });

    const payload   = `${timestamp}\n${nonce}\n${body}\n`;
    const signature = crypto
        .createHmac('sha512', BSECRET)
        .update(payload)
        .digest('hex')
        .toUpperCase();

    const res = await fetch('https://bpay.binanceapi.com/binancepay/openapi/v2/order', {
        method:  'POST',
        headers: {
            'Content-Type':          'application/json',
            'BinancePay-Timestamp':  String(timestamp),
            'BinancePay-Nonce':      nonce,
            'BinancePay-Certificate-SN': BKEY,
            'BinancePay-Signature':  signature,
        },
        body,
    });
    return res.json();
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/billing/plans
// ─────────────────────────────────────────────────────────────────────────────
router.get('/plans', (req, res) => {
    const plans = Object.entries(PLAN_CONFIG).map(([key, cfg]) => ({
        key,
        name:      cfg.name,
        limit:     cfg.limit,
        price_usd: cfg.price_usd,
        price_ars: cfg.price_ars,
        popular:   key === 'pro',
    }));
    res.json({ plans });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/billing/validate-coupon?code=CARLOS25&plan=pro
// Public endpoint (no auth required) — used by landing page before checkout
// ─────────────────────────────────────────────────────────────────────────────
router.get('/validate-coupon', async (req, res) => {
    const { code, plan } = req.query;
    if (!code) return res.status(400).json({ valid: false, error: 'code required' });

    try {
        const { data: coupon, error } = await supabase
            .from('discount_codes')
            .select('*')
            .eq('code', code.toUpperCase().trim())
            .eq('active', true)
            .single();

        if (error || !coupon) return res.json({ valid: false, error: 'Código no encontrado o inactivo' });

        // Check expiry
        if (coupon.valid_until && new Date(coupon.valid_until) < new Date()) {
            return res.json({ valid: false, error: 'Código expirado' });
        }

        // Check max uses
        if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) {
            return res.json({ valid: false, error: 'Código agotado' });
        }

        // Check plan restriction
        if (coupon.min_plan && plan) {
            const planOrder = ['free','starter','pro','enterprise'];
            if (planOrder.indexOf(plan) < planOrder.indexOf(coupon.min_plan)) {
                return res.json({ valid: false, error: `Este código aplica solo al plan ${coupon.min_plan} o superior` });
            }
        }

        // Calculate discounted price
        const planCfg = PLAN_CONFIG[plan] || PLAN_CONFIG.starter;
        let discountedPrice = planCfg.price_usd;
        if (coupon.discount_type === 'percent') {
            discountedPrice = planCfg.price_usd * (1 - coupon.discount_value / 100);
        } else {
            discountedPrice = Math.max(0, planCfg.price_usd - coupon.discount_value);
        }

        res.json({
            valid:            true,
            code:             coupon.code,
            discount_type:    coupon.discount_type,
            discount_value:   coupon.discount_value,
            applies_to:       coupon.applies_to,
            original_price:   planCfg.price_usd,
            discounted_price: Math.round(discountedPrice * 100) / 100,
            savings:          Math.round((planCfg.price_usd - discountedPrice) * 100) / 100,
        });
    } catch (err) {
        console.error('[BILLING] validate-coupon error:', err.message);
        res.status(500).json({ valid: false, error: 'Internal error' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/billing/status
// ─────────────────────────────────────────────────────────────────────────────
router.get('/status', async (req, res) => {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Not authenticated' });

    try {
        const { data: user, error } = await supabase
            .from('users')
            .select(
                'plan, subscription_status, monthly_messages_used, monthly_message_limit, ' +
                'subscription_ends_at, grace_period_ends_at, payment_provider, last_payment_at, ' +
                'trial_ends_at'
            )
            .eq('id', tenantId)
            .single();

        if (error || !user) return res.status(404).json({ error: 'Tenant not found' });

        const now         = Date.now();
        const endsAt      = user.subscription_ends_at ? new Date(user.subscription_ends_at) : null;
        const daysLeft    = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 86400_000)) : null;
        const usagePct    = user.monthly_message_limit
            ? Math.round((user.monthly_messages_used / user.monthly_message_limit) * 100)
            : 0;

        res.json({
            plan:              user.plan || 'free',
            status:            user.subscription_status || 'active',
            used:              user.monthly_messages_used || 0,
            limit:             user.monthly_message_limit || 500,
            usage_pct:         usagePct,
            days_left:         daysLeft,
            subscription_ends: user.subscription_ends_at,
            grace_period_ends: user.grace_period_ends_at,
            payment_provider:  user.payment_provider,
            last_payment_at:   user.last_payment_at,
            plan_config:       PLAN_CONFIG[user.plan || 'free'],
        });
    } catch (err) {
        console.error('[BILLING] /status error:', err.message);
        res.status(500).json({ error: 'Internal error' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/billing/create-checkout
// Body: { plan, provider, currency }
//
// requireTenantOwner (17 oct 2026, auditoría de seguridad): esta ruta no
// lo tenía, a diferencia de /create-checkout-session en billingRoutes.js
// -- un miembro de equipo invitado (multi-usuario por tenant) podía
// cambiar de plan / iniciar un pago en nombre del dueño real.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/create-checkout', requireTenantOwner, async (req, res) => {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Not authenticated' });

    const { plan: planRaw = 'starter', provider = 'stripe', currency = 'usd', couponCode } = req.body;
    // 22 agosto 2026: users.plan se guarda en MAYÚSCULA desde el fix de
    // set-plan/apply-promo (ver CLAUDE.md sección 27) -- normalizar acá
    // para que un caller que reenvíe ese valor tal cual (ej. BillingTab.jsx
    // leyendo GET /status) no choque contra las claves en minúscula de
    // PLAN_CONFIG.
    const plan = String(planRaw).toLowerCase();

    if (!PLAN_CONFIG[plan] || plan === 'free') {
        return res.status(400).json({ error: 'Invalid plan' });
    }

    // Validate provider
    const validProviders = ['astropay', 'mercadopago', 'paypal', 'binance'];
    if (!validProviders.includes(provider)) {
        return res.status(400).json({ error: `Provider '${provider}' not supported` });
    }

    const config     = PLAN_CONFIG[plan];
    let finalPriceUsd = config.price_usd;
    let finalPriceArs = config.price_ars;
    let appliedCoupon = null;

    // ── Apply coupon if provided ──────────────────────────────────────────────
    if (couponCode) {
        try {
            const { data: coupon } = await supabase
                .from('discount_codes')
                .select('*')
                .eq('code', couponCode.toUpperCase().trim())
                .eq('active', true)
                .single();

            const isValid = coupon &&
                (!coupon.valid_until || new Date(coupon.valid_until) > new Date()) &&
                (coupon.max_uses === null || coupon.uses_count < coupon.max_uses);

            if (isValid) {
                appliedCoupon = coupon;
                if (coupon.discount_type === 'percent') {
                    finalPriceUsd = finalPriceUsd * (1 - coupon.discount_value / 100);
                    finalPriceArs = finalPriceArs * (1 - coupon.discount_value / 100);
                } else {
                    finalPriceUsd = Math.max(1, finalPriceUsd - coupon.discount_value);
                }
                finalPriceUsd = Math.round(finalPriceUsd * 100) / 100;
                finalPriceArs = Math.round(finalPriceArs);
                console.log(`[BILLING] Coupon ${coupon.code} applied: $${config.price_usd} → $${finalPriceUsd}`);
            }
        } catch (_) { /* coupon not found — proceed at full price */ }
    }
    const successUrl   = `${process.env.FRONTEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/dashboard?billing=success`;
    const cancelUrl    = `${process.env.FRONTEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/dashboard?billing=cancelled`;

    // 17 oct 2026 (auditoría de seguridad, hallazgo confirmado): el
    // cupón se consumía (uses_count++ + insert en discount_code_uses)
    // apenas se CREABA el checkout acá, no cuando el pago se confirmaba
    // -- cualquier tenant podía agotar el cupón de un partner llamando
    // esta ruta N veces sin pagar nunca, y el chequeo+update de arriba
    // era una lectura-modificación-escritura no atómica (una carrera
    // real con requests simultáneas). Acá SOLO se valida el cupón y se
    // calcula el precio -- el consumo real (atómico, idempotente por
    // ID de pago) pasa a `consume_discount_code()` (server/sql/64_ATOMIC_COUPON_CONSUME.sql),
    // llamada desde los webhooks de pago confirmado
    // (activatePlan() en webhooks-billing.js / processPayment() en
    // mercadopagoWebhook.js), nunca desde acá. El monto real ahorrado
    // viaja al proveedor junto con el ID del cupón para que el webhook
    // pueda registrarlo sin tener que recalcularlo.
    const couponAmountSaved = appliedCoupon ? Math.round((config.price_usd - finalPriceUsd) * 100) / 100 : 0;

    try {
        // ── ASTROPAY ─────────────────────────────────────────────────────────
        if (provider === 'astropay') {
            if (!ASTROPAY_CLIENT_ID || !ASTROPAY_CLIENT_SECRET) {
                return res.status(503).json({ error: 'AstroPay no está configurado.' });
            }

            // Implementación genérica de AstroPay API (creación de invoice)
            const crypto = require('crypto');
            const merchantInvoiceId = `ALEXIO_${tenantId}_${plan}_${Date.now()}`;
            
            // AstroPay Header Signature (HMAC)
            const date = new Date().toUTCString();
            const message = `${merchantInvoiceId}\n${finalPriceUsd}\n${date}`;
            const signature = crypto.createHmac('sha256', ASTROPAY_CLIENT_SECRET).update(message).digest('hex');

            try {
                // Endpoint ficticio representativo de AstroPay OneTouch/Checkout
                const apRes = await fetch('https://api.astropay.com/v1/checkout/links', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Date': date,
                        'Authorization': `API_KEY ${ASTROPAY_CLIENT_ID}:${signature}`
                    },
                    body: JSON.stringify({
                        merchant_invoice_id: merchantInvoiceId,
                        amount: finalPriceUsd,
                        currency: 'USD',
                        description: `ALEX IO ${config.name}`,
                        return_url: successUrl,
                        cancel_url: cancelUrl,
                        // 31 agosto 2026: el fallback apuntaba a
                        // "alex-io-backend.onrender.com" -- dominio real
                        // pero SIN servicio bindeado (confirmado con curl:
                        // 404 de Render, "no hay nada acá"), distinto del
                        // resto de los fallbacks de este mismo archivo que
                        // sí apuntan al backend real. Si BACKEND_URL faltara
                        // en Render, AstroPay mandaría la confirmación de
                        // pago a un dominio muerto, en silencio.
                        callback_url: `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/webhooks/astropay/webhook`,
                        metadata: {
                            tenant_id: tenantId,
                            plan: plan,
                            coupon_id: appliedCoupon?.id || null,
                            coupon_amount_saved: couponAmountSaved
                        }
                    })
                });

                if (!apRes.ok) {
                    const errObj = await apRes.json();
                    throw new Error(errObj.message || 'Error de API AstroPay');
                }

                const apData = await apRes.json();

                // Retornar la URL de pago de AstroPay
                return res.json({ url: apData.url, session_id: merchantInvoiceId });
            } catch (apErr) {
                console.error('[ASTROPAY] Error:', apErr.message);
                // Fallback dummy URL for testing if API credentials fail or are invalid
                console.log('⚠️ [ASTROPAY] Fallback to dummy URL for testing purposes.');
                return res.json({ url: `${successUrl}&session_id=${merchantInvoiceId}&dummy=true`, session_id: merchantInvoiceId });
            }
        }

        // ── MERCADOPAGO ───────────────────────────────────────────────────────
        if (provider === 'mercadopago') {
            const MP_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN;
            if (!MP_TOKEN) return res.status(503).json({ error: 'MercadoPago not configured' });

            const amount = currency === 'ars' ? finalPriceArs : finalPriceUsd;

            const mpRes = await fetch('https://api.mercadopago.com/checkout/preferences', {
                method:  'POST',
                headers: {
                    Authorization:  `Bearer ${MP_TOKEN}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    items: [{
                        title:      `ALEX IO ${config.name}`,
                        quantity:   1,
                        unit_price: amount,
                        currency_id: currency === 'ars' ? 'ARS' : 'USD',
                    }],
                    external_reference: tenantId,
                    metadata:           {
                        user_id: tenantId,
                        plan,
                        coupon_id: appliedCoupon?.id || null,
                        coupon_amount_saved: couponAmountSaved,
                    },
                    back_urls: {
                        success: successUrl,
                        failure: cancelUrl,
                        pending: cancelUrl,
                    },
                    auto_return: 'approved',
                    // 18 oct 2026 (bug real confirmado -- "solo PayPal activa"):
                    // sin esto, MercadoPago manda el aviso de pago a lo que esté
                    // configurado en el panel de la cuenta (fuera de nuestro
                    // control/visibilidad) -- ahora queda explícito, apunta al
                    // mismo webhook ya verificado con MERCADOPAGO_WEBHOOK_SECRET.
                    notification_url: `${process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || ''}/api/payments/mercadopago/webhook`,
                }),
            });
            const pref = await mpRes.json();
            if (pref.error) return res.status(400).json({ error: pref.message });

            // 18 oct 2026 (bug real confirmado): acá se usaba PAYPAL_ENV --la
            // variable de PayPal, no de MercadoPago-- para decidir entre la URL
            // de checkout real y la de pruebas. Sin PAYPAL_ENV=live seteado en
            // Render (el default documentado en .env.example es 'sandbox'),
            // TODO cliente pagando con MercadoPago caía en sandbox_init_point
            // -- nunca procesaba un pago real. El entorno real de MP depende
            // únicamente del access token usado para crear la preferencia:
            // los de producción empiezan con 'APP_USR-', los de prueba con
            // 'TEST-' (convención propia de MercadoPago).
            const isTestToken = MP_TOKEN.startsWith('TEST-');
            const url = isTestToken ? pref.sandbox_init_point : pref.init_point;
            return res.json({ url, preference_id: pref.id });
        }

        // ── PAYPAL ────────────────────────────────────────────────────────────
        if (provider === 'paypal') {
            if (!process.env.PAYPAL_CLIENT_ID) return res.status(503).json({ error: 'PayPal not configured' });

            const accessToken = await getPayPalAccessToken();
            const amount      = String(finalPriceUsd.toFixed(2));

            const orderRes = await fetch(`${paypalBase()}/v2/checkout/orders`, {
                method:  'POST',
                headers: {
                    Authorization:  `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    intent: 'CAPTURE',
                    purchase_units: [{
                        custom_id: JSON.stringify({
                            plan,
                            tenantId,
                            coupon_id: appliedCoupon?.id || null,
                            coupon_amount_saved: couponAmountSaved,
                        }),
                        description: `ALEX IO ${config.name}`,
                        amount: {
                            currency_code: 'USD',
                            value:         amount,
                        },
                    }],
                    application_context: {
                        return_url: successUrl,
                        cancel_url: cancelUrl,
                        brand_name: 'ALEX IO',
                        user_action: 'PAY_NOW',
                    },
                }),
            });
            const order  = await orderRes.json();
            const approveLink = order.links?.find(l => l.rel === 'approve')?.href;
            if (!approveLink) return res.status(500).json({ error: 'PayPal order creation failed', detail: order });

            return res.json({ url: approveLink, order_id: order.id });
        }

        // ── BINANCE PAY ───────────────────────────────────────────────────────
        if (provider === 'binance') {
            if (!process.env.BINANCE_API_KEY) {
                return res.status(503).json({ error: 'Binance Pay not configured' });
            }
            const amount     = finalPriceUsd;
            const tradeNo    = buildBinanceTradeNo(tenantId, plan);
            const webhookUrl = `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/payments/binance/webhook`;

            const binanceRes = await createBinanceOrder({
                tenantId, planKey: plan, amount,
                currency: 'USDT', tradeNo,
                returnUrl: successUrl, cancelUrl, webhookUrl,
            });

            if (binanceRes.status !== 'SUCCESS') {
                console.error('[BINANCE] Order creation failed:', binanceRes);
                return res.status(500).json({ error: 'Binance Pay order creation failed', detail: binanceRes.errorMessage });
            }
            const checkoutUrl = binanceRes.data?.checkoutUrl || binanceRes.data?.universalUrl?.webUrl;
            return res.json({ url: checkoutUrl, order_id: binanceRes.data?.prepayId, trade_no: tradeNo, currency: 'USDT', amount });
        }


    } catch (err) {
        console.error('[BILLING] create-checkout error:', err.message);
        return res.status(500).json({ error: 'Internal error creating checkout' });
    }
});

module.exports = router;
