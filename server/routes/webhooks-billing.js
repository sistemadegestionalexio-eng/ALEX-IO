/**
 * server/routes/webhooks-billing.js
 *
 * Unified billing webhook router — Stripe, MercadoPago, PayPal, Binance Pay.
 * Mount AFTER express.json() EXCEPT Stripe which needs rawBody.
 * NOTE: server/index.js already captures req.rawBody globally via
 *       express.json({ verify: (req,res,buf) => { req.rawBody = buf; } })
 *       so Stripe signature verification works without special route ordering.
 */

'use strict';

const express    = require('express');
const router     = express.Router();
const https      = require('https');
const crypto     = require('crypto');
const { createClient } = require('@supabase/supabase-js');

// ── Supabase ──────────────────────────────────────────────────────────────────
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
);

// ── Stripe SDK (already in package.json) ─────────────────────────────────────
let stripe = null;
if (process.env.STRIPE_SECRET_KEY) {
    stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
}

// ── Plan config ───────────────────────────────────────────────────────────────
const PLAN_CONFIG = {
    free:       { limit: 500,    price_usd: 0,   price_ars: 0      },
    starter:    { limit: 5000,   price_usd: 29,  price_ars: 29000  },
    pro:        { limit: 25000,  price_usd: 79,  price_ars: 79000  },
    enterprise: { limit: 100000, price_usd: 199, price_ars: 199000 },
};

// ── PayPal base URL helper ────────────────────────────────────────────────────
function paypalBase() {
    return process.env.PAYPAL_ENV === 'live'
        ? 'https://api.paypal.com'
        : 'https://api.sandbox.paypal.com';
}

// ── Shared: activate a plan for a tenant ─────────────────────────────────────
async function activatePlan(tenantId, planKey, provider, subscriptionId = null) {
    const config = PLAN_CONFIG[planKey] || PLAN_CONFIG.starter;
    const updateData = {
        plan:                  planKey,
        subscription_status:   'active',
        monthly_message_limit: config.limit,
        monthly_messages_used: 0,
        subscription_ends_at:  new Date(Date.now() + 30 * 86400_000).toISOString(),
        payment_provider:      provider,
        last_payment_at:       new Date().toISOString(),
        updated_at:            new Date().toISOString(),
    };

    if (provider === 'stripe'       && subscriptionId) updateData.stripe_subscription_id = subscriptionId;
    if (provider === 'paypal'       && subscriptionId) updateData.paypal_subscription_id  = subscriptionId;
    if (provider === 'mercadopago'  && subscriptionId) updateData.mp_subscription_id       = subscriptionId;
    if (provider === 'binance'      && subscriptionId) updateData.binance_order_id          = subscriptionId;

    const { error } = await supabase.from('users').update(updateData).eq('id', tenantId);
    if (error) {
        console.error(`[BILLING] ❌ activatePlan DB error for ${tenantId}:`, error.message);
    } else {
        console.log(`[BILLING] ✅ Plan ${planKey} activado para tenant ${tenantId} via ${provider}`);
        
        // --- AFILIADOS / PARTNERS: Generate Commission ---
        try {
            // 1. Check if user is referred
            const { data: referral } = await supabase
                .from('referrals')
                .select('partner_id, conversion_status')
                .eq('tenant_id', tenantId)
                .maybeSingle();

            if (referral) {
                // Get partner commission rate
                const { data: partner } = await supabase
                    .from('partners')
                    .select('commission_rate')
                    .eq('id', referral.partner_id)
                    .eq('status', 'active')
                    .maybeSingle();

                if (partner) {
                    const rate = parseFloat(partner.commission_rate || 20) / 100;
                    const amountPaid = config.price_usd; // Using standard USD price for simplicity
                    const commissionAmt = amountPaid * rate;
                    const period = new Date().toISOString().slice(0, 7); // YYYY-MM

                    await supabase.from('commissions').insert({
                        partner_id: referral.partner_id,
                        tenant_id: tenantId,
                        subscription_id: subscriptionId,
                        billing_provider: provider,
                        amount: amountPaid,
                        commission_rate: partner.commission_rate || 20,
                        commission_amount: commissionAmt,
                        status: 'pending_clearance',
                        billing_period: period
                    });

                    // Update referral status to paying if not already
                    if (referral.conversion_status !== 'paying') {
                        await supabase.from('referrals')
                            .update({ conversion_status: 'paying', converted_at: new Date().toISOString() })
                            .eq('tenant_id', tenantId);
                    }
                    console.log(`[PARTNERS] 💰 Comisión generada para partner ${referral.partner_id}: $${commissionAmt}`);
                }
            }
        } catch (commErr) {
            console.error(`[PARTNERS] Error generating commission:`, commErr.message);
        }
    }

    // Evict message-limit cache so next message sees new limit immediately
    try {
        const { evictCache } = require('../middleware/messageLimit');
        evictCache(tenantId);
    } catch (_) { /* messageLimit not loaded yet */ }
}

// ── Shared: update subscription status ───────────────────────────────────────
async function setSubscriptionStatus(tenantId, status, extra = {}) {
    const { error } = await supabase
        .from('users')
        .update({ subscription_status: status, updated_at: new Date().toISOString(), ...extra })
        .eq('id', tenantId);
    if (error) console.error(`[BILLING] setSubscriptionStatus error:`, error.message);
}

// ── Helper: get PayPal OAuth token ───────────────────────────────────────────
async function getPayPalAccessToken() {
    const creds = Buffer.from(
        `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`
    ).toString('base64');

    const res = await fetch(`${paypalBase()}/v1/oauth2/token`, {
        method:  'POST',
        headers: { Authorization: `Basic ${creds}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body:    'grant_type=client_credentials',
    });
    const json = await res.json();
    return json.access_token;
}

// ─────────────────────────────────────────────────────────────────────────────
// STRIPE WEBHOOK  POST /api/payments/stripe/webhook
// ─────────────────────────────────────────────────────────────────────────────
router.post('/stripe/webhook', async (req, res) => {
    if (!stripe) return res.status(503).json({ error: 'Stripe not configured' });

    const sig     = req.headers['stripe-signature'];
    const rawBody = req.rawBody; // captured by global express.json verify

    let event;
    try {
        event = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
        console.error('[STRIPE] Signature verification failed:', err.message);
        return res.status(400).json({ error: `Webhook Error: ${err.message}` });
    }

    const obj = event.data.object;

    try {
        switch (event.type) {
            case 'checkout.session.completed': {
                const tenantId  = obj.metadata?.userId || obj.client_reference_id;
                const planKey   = obj.metadata?.plan || 'starter';
                const subId     = obj.subscription;
                const custId    = obj.customer;
                if (tenantId) {
                    await activatePlan(tenantId, planKey, 'stripe', subId);
                    if (custId) {
                        await supabase.from('users').update({ stripe_customer_id: custId }).eq('id', tenantId);
                    }
                }
                break;
            }

            case 'invoice.payment_succeeded': {
                const custId = obj.customer;
                const subId  = obj.subscription;
                if (custId) {
                    const { data: tenant } = await supabase
                        .from('users').select('id, plan').eq('stripe_customer_id', custId).single();
                    if (tenant) {
                        await activatePlan(tenant.id, tenant.plan || 'starter', 'stripe', subId);
                    }
                }
                break;
            }

            case 'invoice.payment_failed': {
                const custId = obj.customer;
                if (custId) {
                    const { data: tenant } = await supabase
                        .from('users').select('id').eq('stripe_customer_id', custId).single();
                    if (tenant) {
                        await setSubscriptionStatus(tenant.id, 'grace_period', {
                            grace_period_ends_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
                        });
                        console.log(`[STRIPE] ⚠️ Pago fallido para ${tenant.id} — grace period activado`);
                    }
                }
                break;
            }

            case 'customer.subscription.deleted': {
                const custId = obj.customer;
                if (custId) {
                    const { data: tenant } = await supabase
                        .from('users').select('id').eq('stripe_customer_id', custId).single();
                    if (tenant) {
                        await setSubscriptionStatus(tenant.id, 'cancelled');
                        console.log(`[STRIPE] ❌ Suscripción cancelada para ${tenant.id}`);
                    }
                }
                break;
            }

            default:
                console.log(`[STRIPE] Evento ignorado: ${event.type}`);
        }
    } catch (err) {
        console.error('[STRIPE] Error procesando evento:', err.message);
        return res.status(500).json({ error: 'Internal error processing webhook' });
    }

    res.json({ received: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// MERCADOPAGO WEBHOOK  POST /api/payments/mercadopago/webhook
// ─────────────────────────────────────────────────────────────────────────────
router.post('/mercadopago/webhook', async (req, res) => {
    const MP_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!MP_TOKEN) return res.status(503).json({ error: 'MercadoPago not configured' });

    // Verify HMAC-SHA256 signature
    const sigHeader = req.headers['x-signature'] || '';
    const tsMatch   = sigHeader.match(/ts=([^,]+)/);
    const v1Match   = sigHeader.match(/v1=([^,]+)/);
    if (tsMatch && v1Match) {
        const ts        = tsMatch[1];
        const expected  = v1Match[1];
        const toSign    = `id:${req.query.id};request-id:${req.headers['x-request-id']};ts:${ts};`;
        const computed  = crypto.createHmac('sha256', MP_TOKEN).update(toSign).digest('hex');
        if (computed !== expected) {
            console.warn('[MP] Firma inválida');
            return res.status(401).json({ error: 'Invalid signature' });
        }
    }

    const { type, data } = req.body;
    console.log(`[MP] Evento recibido: ${type}`, data);

    try {
        if (type === 'payment') {
            const paymentId = data?.id;
            if (!paymentId) return res.json({ received: true });

            // Fetch payment details from MP API
            const mpRes  = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
                headers: { Authorization: `Bearer ${MP_TOKEN}` },
            });
            const payment = await mpRes.json();

            if (payment.status === 'approved') {
                const tenantId = payment.metadata?.user_id || payment.external_reference;
                const planKey  = payment.metadata?.plan || 'starter';
                if (tenantId) {
                    await activatePlan(tenantId, planKey, 'mercadopago', String(paymentId));
                }
            }
        }

        if (type === 'subscription_preapproval') {
            const subId     = data?.id;
            const subRes    = await fetch(`https://api.mercadopago.com/preapproval/${subId}`, {
                headers: { Authorization: `Bearer ${MP_TOKEN}` },
            });
            const sub = await subRes.json();

            if (sub.status === 'authorized') {
                const tenantId = sub.external_reference;
                const planKey  = sub.reason?.toLowerCase().includes('pro') ? 'pro'
                    : sub.reason?.toLowerCase().includes('enterprise') ? 'enterprise'
                    : 'starter';
                if (tenantId) {
                    await activatePlan(tenantId, planKey, 'mercadopago', subId);
                }
            }
        }
    } catch (err) {
        console.error('[MP] Error procesando webhook:', err.message);
        return res.status(500).json({ error: 'Internal error' });
    }

    res.json({ received: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYPAL WEBHOOK  POST /api/payments/paypal/webhook
// ─────────────────────────────────────────────────────────────────────────────
router.post('/paypal/webhook', async (req, res) => {
    if (!process.env.PAYPAL_CLIENT_ID) return res.status(503).json({ error: 'PayPal not configured' });

    // Verify webhook via PayPal API
    try {
        const accessToken = await getPayPalAccessToken();
        const verifyRes   = await fetch(`${paypalBase()}/v1/notifications/verify-webhook-signature`, {
            method:  'POST',
            headers: {
                Authorization:  `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                auth_algo:         req.headers['paypal-auth-algo'],
                cert_url:          req.headers['paypal-cert-url'],
                transmission_id:   req.headers['paypal-transmission-id'],
                transmission_sig:  req.headers['paypal-transmission-sig'],
                transmission_time: req.headers['paypal-transmission-time'],
                webhook_id:        process.env.PAYPAL_WEBHOOK_ID,
                webhook_event:     req.body,
            }),
        });
        const verify = await verifyRes.json();
        if (verify.verification_status !== 'SUCCESS') {
            console.warn('[PAYPAL] Webhook verification failed:', verify);
            return res.status(401).json({ error: 'Invalid webhook signature' });
        }
    } catch (err) {
        console.error('[PAYPAL] Verification error:', err.message);
        return res.status(500).json({ error: 'Verification failed' });
    }

    const { event_type: eventType, resource } = req.body;
    console.log(`[PAYPAL] Evento: ${eventType}`);

    try {
        const tenantId = resource?.custom_id
            || resource?.purchase_units?.[0]?.custom_id
            || resource?.purchase_units?.[0]?.payments?.captures?.[0]?.custom_id;

        switch (eventType) {
            case 'PAYMENT.CAPTURE.COMPLETED':
            case 'PAYMENT.SALE.COMPLETED': {
                const planKey = resource?.custom?.plan || 'starter';
                if (tenantId) await activatePlan(tenantId, planKey, 'paypal', resource.id);
                break;
            }

            case 'BILLING.SUBSCRIPTION.ACTIVATED': {
                const planKey = resource?.plan_id ? 'pro' : 'starter'; // Map plan_id → plan key as needed
                const subId   = resource?.id;
                if (tenantId) await activatePlan(tenantId, planKey, 'paypal', subId);
                break;
            }

            case 'BILLING.SUBSCRIPTION.CANCELLED': {
                if (tenantId) {
                    await setSubscriptionStatus(tenantId, 'cancelled');
                    console.log(`[PAYPAL] ❌ Suscripción cancelada para ${tenantId}`);
                }
                break;
            }

            default:
                console.log(`[PAYPAL] Evento ignorado: ${eventType}`);
        }
    } catch (err) {
        console.error('[PAYPAL] Error procesando evento:', err.message);
        return res.status(500).json({ error: 'Internal error' });
    }

    res.json({ received: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// BINANCE PAY WEBHOOK  POST /api/payments/binance/webhook
// Docs: https://developers.binance.com/docs/binance-pay/api-order-notify
// ─────────────────────────────────────────────────────────────────────────────
router.post('/binance/webhook', async (req, res) => {
    const BINANCE_KEY    = process.env.BINANCE_API_KEY;
    const BINANCE_SECRET = process.env.BINANCE_API_SECRET;
    if (!BINANCE_KEY || !BINANCE_SECRET) {
        return res.status(503).json({ returnCode: 'FAIL', returnMessage: 'Binance Pay not configured' });
    }

    // ── Signature verification (HMAC-SHA512) ─────────────────────────────────
    // Binance sends: BinancePay-Timestamp, BinancePay-Nonce, BinancePay-Signature
    const timestamp = req.headers['binancepay-timestamp'];
    const nonce     = req.headers['binancepay-nonce'];
    const sigHeader = req.headers['binancepay-signature'];

    if (timestamp && nonce && sigHeader) {
        const rawBody   = req.rawBody ? req.rawBody.toString() : JSON.stringify(req.body);
        const payload   = `${timestamp}\n${nonce}\n${rawBody}\n`;
        const computed  = crypto
            .createHmac('sha512', BINANCE_SECRET)
            .update(payload)
            .digest('hex')
            .toUpperCase();

        if (computed !== sigHeader.toUpperCase()) {
            console.warn('[BINANCE] ❌ Firma inválida');
            // Binance expects specific response format on failure
            return res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Invalid signature' });
        }
    }

    const { bizType, bizStatus, bizId, data: dataStr } = req.body;
    console.log(`[BINANCE] Evento: ${bizType} | Status: ${bizStatus} | Order: ${bizId}`);

    // Binance sends data as a JSON string — parse it
    let data = {};
    try {
        data = typeof dataStr === 'string' ? JSON.parse(dataStr) : (dataStr || {});
    } catch (_) {
        data = {};
    }

    try {
        // PAY_SUCCESS: payment completed successfully
        if (bizType === 'PAY' && bizStatus === 'PAY_SUCCESS') {
            // tenantId and plan are embedded in the order's merchantTradeNo or goodsName
            // Convention: merchantTradeNo = "ALEXIO_{tenantId}_{plan}_{timestamp}"
            const tradeNo  = data.merchantTradeNo || bizId || '';
            const parts    = tradeNo.split('_'); // ['ALEXIO', tenantId, plan, timestamp]
            const tenantId = parts[1] || data.buyer?.referenceBuyerId;
            const planKey  = parts[2] || 'starter';
            const currency = data.currency || 'USDT';
            const amount   = data.orderAmount;

            if (tenantId) {
                await activatePlan(tenantId, planKey, 'binance', bizId);
                console.log(`[BINANCE] ✅ Pago de ${amount} ${currency} confirmado para tenant ${tenantId}`);
            } else {
                console.warn(`[BINANCE] ⚠️ No se pudo extraer tenantId de merchantTradeNo: ${tradeNo}`);
            }
        }

        // ORDER_CLOSED: order expired or cancelled — no action needed
        if (bizStatus === 'ORDER_CLOSED' || bizStatus === 'PAY_CLOSED') {
            console.log(`[BINANCE] Orden ${bizId} cerrada/expirada — sin acción`);
        }

    } catch (err) {
        console.error('[BINANCE] Error procesando webhook:', err.message);
        // Still return 200 to Binance so it doesn't retry
        return res.json({ returnCode: 'FAIL', returnMessage: err.message });
    }

    // Binance requires this exact response to acknowledge receipt
    res.json({ returnCode: 'SUCCESS', returnMessage: null });
});

module.exports = router;
