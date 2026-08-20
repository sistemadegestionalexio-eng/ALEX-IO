const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const paymentService = require('../services/paymentService');
const cryptoService = require('../services/cryptoPaymentService');
const mpService = require('../services/mercadopagoService');
const paypalService = require('../services/paypalService');

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): mismo patrón
// ya corregido en el resto de las rutas -- err.message crudo tanto a
// clientes reales (checkout/capture) como a webhooks de proveedores de
// pago (MP/PayPal, que solo necesitan el status code, nunca el detalle).
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ── Plan config (prices in USD) ──────────────────────────────
const PLANS = {
    starter: {
        label: 'Starter',
        price_usd: 29,
        price_ars: 29000,
        max_messages: 5000,
        max_bots: 1,
    },
    pro: {
        label: 'Pro',
        price_usd: 49,
        price_ars: 49000,
        max_messages: 20000,
        max_bots: 5,
    },
    enterprise: {
        label: 'Enterprise',
        price_usd: 99,
        price_ars: 99000,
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
        astropay: !!process.env.ASTROPAY_CLIENT_ID,
        mercadopago: mpService.isEnabled(),
        paypal: paypalService.isEnabled(),
        paypal_mode: process.env.PAYPAL_MODE || 'sandbox',
        crypto: true,
    }});
});

// ── ASTROPAY CHECKOUT ──────────────────────────────────────────
router.post('/astropay/checkout', async (req, res) => {
    try {
        const { email, plan, tenantId } = req.body;
        const planConfig = PLANS[plan?.toLowerCase()];
        if (!planConfig) {
            return res.status(400).json({ error: 'Plan inválido.' });
        }
        if (!process.env.ASTROPAY_CLIENT_ID || !process.env.ASTROPAY_CLIENT_SECRET) {
            return res.status(503).json({ error: 'AstroPay no está configurado.' });
        }
        
        // Simulación o llamada a AstroPay
        const merchantInvoiceId = `ALEXIO_${tenantId || email}_${plan}_${Date.now()}`;
        const amount = planConfig.price_usd;

        // Implementación genérica / Placeholder de URL (asumiendo que AstroPay API retorna un link)
        const url = `${process.env.FRONTEND_URL || ''}/#/payment-success?session_id=${merchantInvoiceId}&dummy=true`;
        
        res.json({ url, session_id: merchantInvoiceId });
    } catch (error) {
        console.error('[AstroPay Checkout]', error.message);
        res.status(500).json({ error: safeError(error) });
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
        res.status(500).json({ error: safeError(error) });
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
        res.status(400).json({ error: safeError(err) });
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
        res.status(500).json({ error: safeError(error) });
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
        res.status(500).json({ error: safeError(error) });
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
        res.status(400).json({ error: safeError(err) });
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
        res.status(500).json({ error: safeError(error) });
    }
});

router.get('/crypto/invoice/:id', async (req, res) => {
    try {
        const status = await cryptoService.verifyPayment(req.params.id);
        res.json(status);
    } catch (error) {
        res.status(500).json({ error: safeError(error) });
    }
});

module.exports = router;
