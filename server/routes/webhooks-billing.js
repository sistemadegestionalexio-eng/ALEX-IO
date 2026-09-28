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
const PLANS = require('../config/plans');

// ── Supabase ──────────────────────────────────────────────────────────────────
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
);

const ASTROPAY_CLIENT_SECRET = process.env.ASTROPAY_CLIENT_SECRET || null;

// 1 sep 2026: este archivo tenía su propia copia de precios/límites, con
// números viejos ($29/$79/$199) distintos de los reales
// ($39/$147/$297, billingRoutes.js) -- esto calculaba mal el monto de
// cada comisión de afiliado generada acá. Ahora sale de config/plans.js,
// la única fuente real de precio/límite del proyecto.
const PLAN_CONFIG = {
    starter:    { limit: PLANS.STARTER.max_messages_monthly,    price_usd: PLANS.STARTER.price_monthly,    price_ars: PLANS.STARTER.price_ars    },
    pro:        { limit: PLANS.PRO.max_messages_monthly,        price_usd: PLANS.PRO.price_monthly,        price_ars: PLANS.PRO.price_ars        },
    enterprise: { limit: PLANS.ENTERPRISE.max_messages_monthly, price_usd: PLANS.ENTERPRISE.price_monthly, price_ars: PLANS.ENTERPRISE.price_ars },
};

// ── PayPal base URL helper ────────────────────────────────────────────────────
function paypalBase() {
    return process.env.PAYPAL_ENV === 'live'
        ? 'https://api.paypal.com'
        : 'https://api.sandbox.paypal.com';
}

// ── Shared: activate a plan for a tenant ─────────────────────────────────────
async function activatePlan(tenantId, planKey, provider, subscriptionId = null) {
    // 13 sep 2026 (audit externo #2, ALTO confirmado): antes este UPDATE
    // corría sin chequear si esa suscripción/invoice ya se había
    // procesado -- un webhook reintentado (común en los 4 proveedores)
    // volvía a extender subscription_ends_at 30 días y reseteaba
    // monthly_messages_used a 0 cada vez. Mismo criterio ya usado en
    // creditOneOffPurchase() (mismo archivo): chequear contra `payments`
    // por (provider, provider_payment_id) antes de escribir.
    if (subscriptionId) {
        const { data: existing } = await supabase
            .from('payments')
            .select('id')
            .eq('provider', provider)
            .eq('provider_payment_id', String(subscriptionId))
            .maybeSingle();
        if (existing) {
            console.log(`[BILLING] ${provider}/${subscriptionId} ya procesado -- omitido (idempotencia).`);
            return;
        }
    }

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

    if (provider === 'astropay'     && subscriptionId) updateData.astropay_invoice_id = subscriptionId;
    if (provider === 'paypal'       && subscriptionId) updateData.paypal_subscription_id  = subscriptionId;
    if (provider === 'mercadopago'  && subscriptionId) updateData.mp_subscription_id       = subscriptionId;
    if (provider === 'binance'      && subscriptionId) updateData.binance_order_id          = subscriptionId;

    const { error } = await supabase.from('users').update(updateData).eq('id', tenantId);
    if (error) {
        console.error(`[BILLING] ❌ activatePlan DB error for ${tenantId}:`, error.message);
    } else {
        console.log(`[BILLING] ✅ Plan ${planKey} activado para tenant ${tenantId} via ${provider}`);

        // Deja registro en `payments` para que la próxima entrega repetida
        // de ESTE MISMO webhook (reintento del proveedor) se detecte por
        // el chequeo de arriba y no vuelva a activar el plan. Fire-and-forget
        // -- si falla el insert, la activación real ya ocurrió igual, solo
        // se pierde la protección de idempotencia para este caso puntual.
        if (subscriptionId) {
            supabase.from('payments').insert({
                tenant_id: tenantId,
                user_id: tenantId,
                provider,
                provider_payment_id: String(subscriptionId),
                type: 'plan_activation',
                amount_usd: config.price_usd,
                credits_added: 0,
                plan_activated: planKey,
                status: 'completed'
            }).then(({ error: insErr }) => {
                if (insErr) console.warn(`[BILLING] No se pudo registrar payments para idempotencia (${provider}/${subscriptionId}):`, insErr.message);
            });
        }

        // --- AFILIADOS / PARTNERS: Generate Commission ---
        // 1 sep 2026: reemplaza la lógica inline que vivía acá (sin dedup por
        // invoice, sin ventana de clearance real) por commissionEngine.js --
        // ese motor ya estaba construido pero nunca se conectó a nada
        // (confirmado con grep, cero require() en todo el server). Reusarlo
        // agrega gratis el dedup anti-fraude por invoice_id: los 4 proveedores
        // (AstroPay/MercadoPago/PayPal/Binance) reintentan un webhook si no
        // reciben 200 a tiempo, y sin dedup eso generaba una comisión
        // duplicada por cada reintento. El subscriptionId que cada webhook ya
        // pasa (merchant_invoice_id/paymentId/resource.id/bizId) es único por
        // transacción real en cada proveedor, así que sirve tal cual como
        // invoiceId para ese dedup.
        try {
            const { markReferralConverted, generateCommission } = require('../services/commissionEngine');
            await markReferralConverted({ tenantId });
            await generateCommission({
                tenantId,
                invoiceId: subscriptionId,
                subscriptionId,
                amount: config.price_usd,
                currency: 'USD',
                billingProvider: provider,
            });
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

// ── Shared: acreditar una compra one-off (créditos de campaña o pase
// Closer de $19) -- distinto de activatePlan() (suscripción recurrente).
// Idempotente vía la tabla `payments` (mismo criterio ya usado en
// mercadopagoWebhook.js's processPayment()) -- necesario acá porque
// PayPal puede reintentar la entrega del mismo webhook.
async function creditOneOffPurchase(tenantId, type, paymentId, amountUsd) {
    const { data: existing } = await supabase.from('payments').select('id').eq('provider_payment_id', paymentId).maybeSingle();
    if (existing) {
        console.log(`[PAYPAL] Pago ${paymentId} ya procesado -- omitido (idempotencia).`);
        return;
    }

    let creditsAdded = 0;
    if (type === 'campaign_credits') {
        const { data: user } = await supabase.from('users').select('campaign_credits_balance').eq('id', tenantId).maybeSingle();
        creditsAdded = 1000;
        await supabase.from('users').update({ campaign_credits_balance: (user?.campaign_credits_balance || 0) + creditsAdded }).eq('id', tenantId);
    } else if (type === 'closer_campaign_pass') {
        const { data: bs } = await supabase.from('business_settings').select('closer_paid_campaign_credits').eq('tenant_id', tenantId).maybeSingle();
        creditsAdded = 1;
        await supabase.from('business_settings').upsert(
            { tenant_id: tenantId, closer_paid_campaign_credits: (bs?.closer_paid_campaign_credits || 0) + creditsAdded },
            { onConflict: 'tenant_id' }
        );
    }

    await supabase.from('payments').insert({
        tenant_id: tenantId,
        user_id: tenantId,
        provider: 'paypal',
        provider_payment_id: paymentId,
        type,
        amount_usd: amountUsd,
        credits_added: creditsAdded,
        plan_activated: null,
        status: 'completed'
    });
    console.log(`[PAYPAL] ✅ Compra one-off acreditada: ${type} para tenant ${tenantId}`);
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
// ASTROPAY WEBHOOK  POST /api/webhooks/astropay/webhook
// ─────────────────────────────────────────────────────────────────────────────
router.post('/astropay/webhook', async (req, res) => {
    if (!ASTROPAY_CLIENT_SECRET) return res.status(503).json({ error: 'AstroPay no configurado' });

    // 13 sep 2026 (audit externo #2, CRÍTICO confirmado): antes, la firma
    // solo se verificaba SI el header x-astropay-signature venía en la
    // request -- si se omitía, se seguía de largo y se procesaba el evento
    // igual, activando un plan con tenant_id/plan controlados por quien
    // mandara el POST. Fail-closed real: sin header, se rechaza.
    const sigHeader = req.headers['x-astropay-signature'];
    if (!sigHeader) {
        console.warn('[ASTROPAY] ❌ Falta x-astropay-signature');
        return res.status(401).json({ error: 'Missing signature' });
    }
    {
        const rawBody = req.rawBody ? req.rawBody.toString() : JSON.stringify(req.body);
        const computed = crypto.createHmac('sha256', ASTROPAY_CLIENT_SECRET).update(rawBody).digest('hex');
        if (computed !== sigHeader) {
            console.warn('[ASTROPAY] ❌ Firma inválida');
            return res.status(401).json({ error: 'Invalid signature' });
        }
    }

    const { merchant_invoice_id, status, amount, metadata } = req.body;
    console.log(`[ASTROPAY] Webhook recibido | Invoice: ${merchant_invoice_id} | Status: ${status}`);

    try {
        if (status === 'APPROVED' || status === 'PAID') {
            const tenantId = metadata?.tenant_id;
            const planKey  = metadata?.plan || 'starter';

            if (tenantId) {
                await activatePlan(tenantId, planKey, 'astropay', merchant_invoice_id);
            }
        } else if (status === 'REJECTED' || status === 'CANCELLED') {
            console.log(`[ASTROPAY] ⚠️ Pago fallido o cancelado para invoice ${merchant_invoice_id}`);
            // Manejo de cancelación si es necesario
        }
    } catch (err) {
        console.error('[ASTROPAY] Error procesando evento:', err.message);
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

    // 13 sep 2026 (audit externo #2, CRÍTICO confirmado -- regresión real:
    // este mismo patrón ya se había encontrado y corregido en
    // mercadopagoWebhook.js, sección 61 de CLAUDE.md, pero nunca se
    // replicó acá): antes, la firma solo se verificaba SI se lograban
    // extraer `ts` Y `v1` del header x-signature -- si faltaba o venía mal
    // formado, se seguía de largo y se consultaba el pago real en la API
    // de MercadoPago igual, activando un plan si estaba "approved".
    // MercadoPago es uno de los 3 medios de pago realmente activos hoy --
    // fail-closed real acá, sin excepción.
    const sigHeader = req.headers['x-signature'] || '';
    const tsMatch   = sigHeader.match(/ts=([^,]+)/);
    const v1Match   = sigHeader.match(/v1=([^,]+)/);
    if (!tsMatch || !v1Match) {
        console.warn('[MP] ❌ Falta o está mal formado el header x-signature');
        return res.status(401).json({ error: 'Missing or malformed signature' });
    }
    {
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
        // 2 sep 2026: `resource?.custom_id` es un STRING JSON crudo
        // (`paypalService.createOrder()` arma `custom_id:
        // JSON.stringify({plan, tenantId})`) -- este handler nunca lo
        // parseaba, así que `tenantId` terminaba siendo el string JSON
        // completo (no el UUID real) y `resource?.custom?.plan` (un campo
        // que PayPal no manda, `custom` no existe) siempre daba
        // `undefined` -- cualquier PAYMENT.CAPTURE.COMPLETED real de PayPal
        // activaba 'starter' para un tenantId corrupto. Se parsea de
        // verdad antes de usarlo.
        let customData = {};
        try {
            const rawCustomId = resource?.custom_id
                || resource?.purchase_units?.[0]?.custom_id
                || resource?.purchase_units?.[0]?.payments?.captures?.[0]?.custom_id;
            customData = rawCustomId ? JSON.parse(rawCustomId) : {};
        } catch (parseErr) {
            console.warn('[PAYPAL] No se pudo parsear custom_id:', parseErr.message);
        }
        const tenantId = customData.tenantId;

        switch (eventType) {
            case 'PAYMENT.CAPTURE.COMPLETED':
            case 'PAYMENT.SALE.COMPLETED': {
                const purchaseType = customData.plan;
                // buy-credits (billingRoutes.js) reusa este mismo campo
                // `plan` para mandar 'campaign_credits'/'closer_campaign_pass'
                // -- no son planes de suscripción reales, van por un
                // camino de crédito one-off en vez de activatePlan().
                if (purchaseType === 'campaign_credits' || purchaseType === 'closer_campaign_pass') {
                    if (tenantId) {
                        const amountUsd = resource?.amount?.value ? parseFloat(resource.amount.value) : null;
                        await creditOneOffPurchase(tenantId, purchaseType, resource.id, amountUsd);
                    }
                } else {
                    const planKey = purchaseType || 'starter';
                    if (tenantId) await activatePlan(tenantId, planKey, 'paypal', resource.id);
                }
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
                    // Afiliados: marca el referral como 'churned' -- sin esto
                    // referrals.conversion_status nunca sale de 'paying', y
                    // el churnRate del dashboard del partner queda en 0%
                    // siempre, aunque haya cancelaciones reales.
                    try {
                        const { handleChurn } = require('../services/commissionEngine');
                        await handleChurn({ tenantId, subscriptionId: resource?.id });
                    } catch (churnErr) {
                        console.error('[PARTNERS] Error registrando churn:', churnErr.message);
                    }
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

    // 13 sep 2026 (audit externo #2, CRÍTICO confirmado): antes, la firma
    // solo se verificaba SI los 3 headers estaban presentes -- si faltaba
    // cualquiera de los 3, se seguía de largo y se procesaba el evento
    // igual, activando un plan con datos del body. Fail-closed real.
    // Binance sends: BinancePay-Timestamp, BinancePay-Nonce, BinancePay-Signature
    const timestamp = req.headers['binancepay-timestamp'];
    const nonce     = req.headers['binancepay-nonce'];
    const sigHeader = req.headers['binancepay-signature'];

    if (!timestamp || !nonce || !sigHeader) {
        console.warn('[BINANCE] ❌ Faltan headers de firma');
        return res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Missing signature headers' });
    }
    {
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
