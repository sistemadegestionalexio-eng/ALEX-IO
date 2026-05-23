const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const paymentService = require('../services/paymentService');
const cryptoService = require('../services/cryptoPaymentService');
const mpService = require('../services/mercadopagoService');
const paypalService = require('../services/paypalService');

// ── Plan config (prices in USD) ──────────────────────────────
const PLANS = {
    starter: {
        label: 'Starter',
        price_usd: 29,
        price_ars: 29000,
        stripe_price_id: process.env.STRIPE_PRICE_STARTER || null,
        max_messages: 5000,
        max_bots: 1,
    },
    pro: {
        label: 'Pro',
        price_usd: 49,
        price_ars: 49000,
        stripe_price_id: process.env.STRIPE_PRICE_PRO || null,
        max_messages: 20000,
        max_bots: 5,
    },
    enterprise: {
        label: 'Enterprise',
        price_usd: 99,
        price_ars: 99000,
        stripe_price_id: process.env.STRIPE_PRICE_ENTERPRISE || null,
        max_messages: 999999,
        max_bots: 99,
    },
};

// ── Shared: update public.users after payment ────────────────
async function activatePlan(tenantIdentifier, plan, daysToAdd = 30) {
    if (!supabase || !plan) return;
    const planConfig = PLANS[plan.toLowerCase()];
    if (!planConfig) return;

    const endDate = new Date(Date.now() + daysToAdd * 86400000).toISOString();

    // Try by id first, then by email
    const updatePayload = {
        plan: plan.toLowerCase(),
        subscription_status: 'active',
        subscription_ends_at: endDate,
        monthly_message_limit: planConfig.max_messages,
        updated_at: new Date().toISOString(),
    };

    const { error: e1 } = await supabase.from('users')
        .update(updatePayload)
        .eq('id', tenantIdentifier);

    if (e1) {
        // fallback: match by email
        await supabase.from('users')
            .update(updatePayload)
            .eq('email', tenantIdentifier);
    }

    console.log(`✅ [Payments] Plan ${plan} activado para ${tenantIdentifier} hasta ${endDate}`);
}

// ── GET /api/payments/plans ──────────────────────────────────
router.get('/plans', (req, res) => {
    res.json({ plans: PLANS, providers: {
        stripe: !!process.env.STRIPE_SECRET_KEY,
        mercadopago: mpService.isEnabled(),
        paypal: paypalService.isEnabled(),
        paypal_mode: process.env.PAYPAL_MODE || 'sandbox',
        crypto: true,
    }});
});

// ── STRIPE CHECKOUT ──────────────────────────────────────────
router.post('/stripe/checkout', async (req, res) => {
    try {
        const { email, plan, tenantId } = req.body;
        const planConfig = PLANS[plan?.toLowerCase()];
        if (!planConfig?.stripe_price_id) {
            return res.status(400).json({ error: 'Plan inválido o Stripe no configurado para este plan.' });
        }
        const session = await paymentService.createCheckoutSession(
            email,
            planConfig.stripe_price_id,
            `${process.env.FRONTEND_URL || ''}/#/payment-success?session_id={CHECKOUT_SESSION_ID}`,
            `${process.env.FRONTEND_URL || ''}/#/pricing`,
            { plan: plan.toLowerCase(), tenantId: tenantId || email }
        );
        res.json({ url: session.url });
    } catch (error) {
        console.error('[Stripe Checkout]', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ── STRIPE WEBHOOK ───────────────────────────────────────────
router.post('/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const sig = req.headers['stripe-signature'];
    try {
        const event = paymentService.constructWebhookEvent(req.body, sig);
        console.log(`🔔 [Stripe] Evento: ${event.type}`);

        if (['checkout.session.completed', 'invoice.payment_succeeded'].includes(event.type)) {
            const obj = event.data.object;
            const meta = obj.metadata || {};
            const tenantId = meta.tenantId || obj.customer_email;
            const plan = meta.plan || 'pro';
            await activatePlan(tenantId, plan);
        } else if (event.type === 'customer.subscription.deleted') {
            const customerId = event.data.object.customer;
            await supabase?.from('users')
                .update({ subscription_status: 'cancelled', updated_at: new Date().toISOString() })
                .eq('stripe_customer_id', customerId);
        }

        res.json({ received: true });
    } catch (err) {
        console.error('❌ [Stripe Webhook]', err.message);
        res.status(400).send(`Webhook Error: ${err.message}`);
    }
});

// ── MERCADOPAGO CHECKOUT ─────────────────────────────────────
router.post('/mercadopago/checkout', async (req, res) => {
    try {
        if (!mpService.isEnabled()) {
            return res.status(501).json({ error: 'MercadoPago no configurado. Agrega MERCADOPAGO_ACCESS_TOKEN en las variables de entorno.' });
        }
        const { email, plan, tenantId, currency = 'ARS' } = req.body;
        const planConfig = PLANS[plan?.toLowerCase()];
        if (!planConfig) return res.status(400).json({ error: 'Plan inválido' });

        const amount = currency === 'ARS' ? planConfig.price_ars : planConfig.price_usd;
        const preference = await mpService.createPreference({
            email, plan: plan.toLowerCase(), tenantId: tenantId || email,
            amount, currency
        });

        res.json({ 
            init_point: preference.init_point,
            sandbox_init_point: preference.sandbox_init_point,
            id: preference.id 
        });
    } catch (error) {
        console.error('[MercadoPago Checkout]', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ── MERCADOPAGO WEBHOOK ──────────────────────────────────────
router.post('/mercadopago/webhook', express.json(), async (req, res) => {
    try {
        if (!mpService.validateWebhook(req)) {
            return res.status(401).json({ error: 'Firma inválida' });
        }

        const { type, data } = req.body;
        console.log(`🔔 [MercadoPago] Evento: ${type}`);

        if (type === 'payment') {
            const payment = await mpService.getPayment(data.id);
            if (payment.status === 'approved') {
                const meta = payment.metadata || {};
                const tenantId = meta.tenant_id || payment.payer?.email;
                const plan = meta.plan || 'pro';
                await activatePlan(tenantId, plan);
            }
        }

        res.json({ received: true });
    } catch (err) {
        console.error('❌ [MP Webhook]', err.message);
        res.status(400).json({ error: err.message });
    }
});

// ── PAYPAL ───────────────────────────────────────────────────
router.post('/paypal/checkout', async (req, res) => {
    try {
        if (!paypalService.isEnabled()) {
            return res.status(501).json({ error: 'PayPal no configurado. Agrega PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET.' });
        }
        const { email, plan, tenantId, currency = 'USD' } = req.body;
        const planConfig = PLANS[plan?.toLowerCase()];
        if (!planConfig) return res.status(400).json({ error: 'Plan inválido' });

        const amount = planConfig.price_usd;
        const order = await paypalService.createOrder({
            plan: plan.toLowerCase(), amount, currency,
            tenantId: tenantId || email, email
        });
        res.json(order);
    } catch (error) {
        console.error('[PayPal Checkout]', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Capture PayPal order after user approves
router.post('/paypal/capture', async (req, res) => {
    try {
        const { orderId, plan, tenantId } = req.body;
        if (!orderId) return res.status(400).json({ error: 'orderId requerido' });

        const capture = await paypalService.captureOrder(orderId);
        if (capture.status === 'COMPLETED') {
            const unit = capture.purchase_units?.[0];
            let meta = {};
            try { meta = JSON.parse(unit?.custom_id || '{}'); } catch {}
            await activatePlan(meta.tenantId || tenantId, meta.plan || plan || 'pro');
            res.json({ success: true, capture });
        } else {
            res.status(400).json({ error: 'Pago no completado', status: capture.status });
        }
    } catch (error) {
        console.error('[PayPal Capture]', error.message);
        res.status(500).json({ error: error.message });
    }
});

// PayPal Webhook
router.post('/paypal/webhook', express.json(), async (req, res) => {
    try {
        paypalService.validateWebhookEvent(req.headers, req.body);
        const { event_type, resource } = req.body;
        console.log(`🔔 [PayPal] Evento: ${event_type}`);

        if (event_type === 'PAYMENT.CAPTURE.COMPLETED') {
            const unit = resource.purchase_units?.[0];
            let meta = {};
            try { meta = JSON.parse(unit?.custom_id || '{}'); } catch {}
            if (meta.tenantId) await activatePlan(meta.tenantId, meta.plan || 'pro');
        }
        res.json({ received: true });
    } catch (err) {
        console.error('❌ [PayPal Webhook]', err.message);
        res.status(400).json({ error: err.message });
    }
});

// ── CRYPTO ───────────────────────────────────────────────────
router.get('/crypto/addresses', (req, res) => {
    res.json(cryptoService.getPaymentAddresses());
});

router.post('/crypto/invoice', async (req, res) => {
    try {
        const { email, plan, currency } = req.body;
        const invoice = await cryptoService.createInvoice(email, plan, currency);
        res.json(invoice);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/crypto/invoice/:id', async (req, res) => {
    try {
        const status = await cryptoService.verifyPayment(req.params.id);
        res.json(status);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
