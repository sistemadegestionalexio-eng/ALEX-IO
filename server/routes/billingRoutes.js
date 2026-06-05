const express = require('express');
const router = express.Router();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const axios = require('axios');
const { authenticateTenant } = require('../middleware/auth');
const { supabaseAdmin } = require('../services/supabaseClient');

const MP_ACCESS_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN;
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

const PLAN_PRICES = {
    pro: process.env.STRIPE_PRO_PRICE_ID, // $147/month
    webchat_addon: process.env.STRIPE_WEBCHAT_PRICE_ID // $49/month
};

// GET current subscription and balances
router.get('/status', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        
        const { data: user } = await supabaseAdmin.from('users').select('plan, campaign_credits_balance, monthly_message_limit, webchat_enabled').eq('id', tenantId).single();
        const { data: sub } = await supabaseAdmin.from('subscriptions').select('*').eq('tenant_id', tenantId).eq('status', 'active').order('created_at', { ascending: false }).limit(1).single();
        
        const { data: payments } = await supabaseAdmin.from('payments').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(5);

        res.json({
            plan: user?.plan || 'starter',
            message_limit: user?.monthly_message_limit || 1500,
            campaign_credits: user?.campaign_credits_balance || 0,
            webchat_enabled: user?.webchat_enabled || false,
            subscription: sub || null,
            recent_payments: payments || []
        });
    } catch (err) {
        console.error('Error fetching billing status:', err);
        res.status(500).json({ error: 'Error fetching billing status' });
    }
});

// CREATE Checkout Session
router.post('/create-checkout-session', authenticateTenant, async (req, res) => {
    try {
        const { plan, provider } = req.body;
        const tenantId = req.tenant.id;

        if (!['pro', 'webchat_addon'].includes(plan)) {
            return res.status(400).json({ error: 'Plan no soportado para auto-checkout' });
        }

        const isAddon = plan === 'webchat_addon';
        const type = isAddon ? 'addon_webchat' : 'subscription';

        if (provider === 'stripe') {
            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{
                    price: PLAN_PRICES[plan],
                    quantity: 1,
                }],
                mode: 'subscription',
                success_url: `${FRONTEND_URL}/dashboard?billing=success`,
                cancel_url: `${FRONTEND_URL}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: {
                    tenant_id: tenantId,
                    user_id: tenantId,
                    plan: plan,
                    type: type
                }
            });
            return res.json({ url: session.url });
        } else if (provider === 'mercadopago') {
            // MercadoPago Preapproval (Suscripción)
            const mpRes = await axios.post('https://api.mercadopago.com/preapproval_plan', {
                reason: `Suscripción ALEX IO - ${plan.toUpperCase()}`,
                auto_recurring: {
                    frequency: 1,
                    frequency_type: 'months',
                    transaction_amount: plan === 'pro' ? 147 : 49,
                    currency_id: 'USD' // O ARS si configurado
                },
                back_url: `${FRONTEND_URL}/dashboard?billing=success`
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
            });

            // En un flujo real, creas el plan y luego mandas al usuario a suscribirse a ese plan.
            // Para simplificar devolvemos el init_point.
            return res.json({ url: mpRes.data.init_point });
        } else {
            return res.status(400).json({ error: 'Provider no soportado' });
        }
    } catch (err) {
        console.error('Checkout error:', err);
        res.status(500).json({ error: 'Error creando sesión de pago' });
    }
});

// BUY Credits (One-off)
router.post('/buy-credits', authenticateTenant, async (req, res) => {
    try {
        const { credits, provider } = req.body;
        const tenantId = req.tenant.id;

        if (credits !== 1000) return res.status(400).json({ error: 'Sólo se pueden comprar paquetes de 1000 créditos' });

        const amountUsd = 49;

        if (provider === 'stripe') {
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
                success_url: `${FRONTEND_URL}/dashboard?billing=success`,
                cancel_url: `${FRONTEND_URL}/dashboard?billing=cancel`,
                client_reference_id: tenantId,
                metadata: {
                    tenant_id: tenantId,
                    user_id: tenantId,
                    type: 'campaign_credits',
                    credits: '1000'
                }
            });
            return res.json({ url: session.url });
        } else if (provider === 'mercadopago') {
            const mpRes = await axios.post('https://api.mercadopago.com/checkout/preferences', {
                items: [{
                    title: '1,000 Créditos de Campaña ALEX IO',
                    quantity: 1,
                    unit_price: amountUsd,
                    currency_id: 'USD'
                }],
                back_urls: {
                    success: `${FRONTEND_URL}/dashboard?billing=success`,
                    failure: `${FRONTEND_URL}/dashboard?billing=cancel`,
                    pending: `${FRONTEND_URL}/dashboard?billing=pending`
                },
                auto_return: 'approved',
                metadata: {
                    tenant_id: tenantId,
                    user_id: tenantId,
                    type: 'campaign_credits',
                    credits: '1000'
                }
            }, {
                headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
            });
            return res.json({ url: mpRes.data.init_point });
        }
    } catch (err) {
        console.error('Buy credits error:', err);
        res.status(500).json({ error: 'Error procesando compra de créditos' });
    }
});

module.exports = router;
