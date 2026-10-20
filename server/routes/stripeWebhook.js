const express = require('express');
const router = express.Router();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { supabaseAdmin } = require('../services/supabaseClient');

router.post('/', async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    try {
        // req.rawBody is captured by the global express.json() verify function in index.js
        if (!req.rawBody) {
            return res.status(400).send('Webhook Error: No raw body found');
        }
        event = stripe.webhooks.constructEvent(req.rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
        console.error(`⚠️ Webhook signature verification failed.`, err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Acknowledge receipt immediately
    res.json({ received: true });

    // Process event in background
    processStripeEvent(event).catch(err => {
        console.error(`❌ Error processing Stripe event ${event.type}:`, err);
    });
});

async function processStripeEvent(event) {
    if (!supabaseAdmin) {
        console.warn('⚠️ Supabase Admin no disponible, ignorando webhook Stripe');
        return;
    }

    const { type, data: { object: stripeObject } } = event;

    if (type === 'checkout.session.completed') {
        const { metadata, subscription, payment_intent } = stripeObject;
        if (!metadata || !metadata.tenant_id) return;
        
        const tenantId = metadata.tenant_id;
        const userId = metadata.user_id;

        // 2 sep 2026: metadata.credits puede ser 'closer_pass' (no
        // numérico) -- parseInt('closer_pass') da NaN, rompería la
        // columna entera credits_added.
        const creditsAddedForLog = metadata.type === 'closer_campaign_pass'
            ? 1
            : (metadata.credits && !isNaN(parseInt(metadata.credits)) ? parseInt(metadata.credits) : 0);

        // Log payment in DB
        await supabaseAdmin.from('payments').insert({
            tenant_id: tenantId,
            user_id: userId,
            provider: 'stripe',
            provider_payment_id: payment_intent || subscription || stripeObject.id,
            type: metadata.type,
            amount_usd: stripeObject.amount_total / 100,
            credits_added: creditsAddedForLog,
            plan_activated: metadata.plan || null,
            status: 'completed'
        });

        if (metadata.type === 'subscription' && metadata.plan) {
            await supabaseAdmin.from('tenants').update({ plan: metadata.plan }).eq('tenant_id', tenantId);
            const limit = metadata.plan === 'pro' ? 15000 : (metadata.plan === 'enterprise' ? 40000 : 1500);
            await supabaseAdmin.from('users').update({ monthly_message_limit: limit, plan: metadata.plan }).eq('id', userId);
            
            // Create or update subscription record
            await supabaseAdmin.from('subscriptions').upsert({
                tenant_id: tenantId,
                user_id: userId,
                plan: metadata.plan,
                provider: 'stripe',
                provider_sub_id: subscription,
                status: 'active'
            }, { onConflict: 'provider_sub_id' });

        } else if (metadata.type === 'campaign_credits') {
            const credits = parseInt(metadata.credits || 0);
            if (credits > 0) {
                const { data: user } = await supabaseAdmin.from('users').select('campaign_credits_balance').eq('id', userId).single();
                const newBalance = (user?.campaign_credits_balance || 0) + credits;
                await supabaseAdmin.from('users').update({ campaign_credits_balance: newBalance }).eq('id', userId);
            }
        } else if (metadata.type === 'closer_campaign_pass') {
            // Pase de campaña Closer -- pago flat de $19, no créditos por
            // lead (sección 128, CLAUDE.md).
            const { data: bs } = await supabaseAdmin.from('business_settings').select('closer_paid_campaign_credits').eq('tenant_id', tenantId).maybeSingle();
            await supabaseAdmin.from('business_settings').upsert(
                { tenant_id: tenantId, closer_paid_campaign_credits: (bs?.closer_paid_campaign_credits || 0) + 1 },
                { onConflict: 'tenant_id' }
            );
        } else if (metadata.type === 'whatsapp_overage_topup') {
            // 20 oct 2026 (ver sql/65_WHATSAPP_OVERAGE_BILLING.sql): acredita
            // el monto real pagado como saldo en dólares -- no "créditos"
            // de mensajes, la tarifa por mensaje varía por país.
            const amountUsd = stripeObject.amount_total / 100;
            const { data: user } = await supabaseAdmin.from('users').select('whatsapp_overage_balance_usd').eq('id', userId).single();
            const newBalance = Number(user?.whatsapp_overage_balance_usd || 0) + amountUsd;
            await supabaseAdmin.from('users').update({ whatsapp_overage_balance_usd: newBalance }).eq('id', userId);
        } else if (metadata.type === 'addon_webchat') {
            await supabaseAdmin.from('users').update({ webchat_enabled: true }).eq('id', userId);
            await supabaseAdmin.from('subscriptions').upsert({
                tenant_id: tenantId,
                user_id: userId,
                plan: 'webchat_addon',
                addon_webchat: true,
                provider: 'stripe',
                provider_sub_id: subscription,
                status: 'active'
            }, { onConflict: 'provider_sub_id' });
        }
    }

    if (type === 'invoice.payment_succeeded') {
        const { subscription, lines } = stripeObject;
        if (!subscription) return;

        const { data: sub } = await supabaseAdmin.from('subscriptions').select('*').eq('provider_sub_id', subscription).single();
        if (!sub) return;

        const periodStart = lines.data[0]?.period?.start ? new Date(lines.data[0].period.start * 1000).toISOString() : new Date().toISOString();
        const periodEnd = lines.data[0]?.period?.end ? new Date(lines.data[0].period.end * 1000).toISOString() : new Date(Date.now() + 30*24*60*60*1000).toISOString();

        await supabaseAdmin.from('subscriptions').update({
            current_period_start: periodStart,
            current_period_end: periodEnd,
            status: 'active'
        }).eq('provider_sub_id', subscription);

        if (!sub.addon_webchat && sub.user_id) {
            // Reset monthly limit for main plans
            const limit = sub.plan === 'pro' ? 15000 : (sub.plan === 'enterprise' ? 40000 : 1500);
            await supabaseAdmin.from('users').update({ monthly_message_limit: limit }).eq('id', sub.user_id);
        }
    }

    if (type === 'invoice.payment_failed') {
        const { subscription } = stripeObject;
        if (!subscription) return;
        await supabaseAdmin.from('subscriptions').update({ status: 'past_due' }).eq('provider_sub_id', subscription);
    }

    if (type === 'customer.subscription.deleted') {
        const { id } = stripeObject;
        const { data: sub } = await supabaseAdmin.from('subscriptions').select('*').eq('provider_sub_id', id).single();
        if (!sub) return;

        await supabaseAdmin.from('subscriptions').update({ status: 'cancelled' }).eq('provider_sub_id', id);

        if (sub.addon_webchat) {
            await supabaseAdmin.from('users').update({ webchat_enabled: false }).eq('id', sub.user_id);
        } else {
            await supabaseAdmin.from('tenants').update({ plan: 'starter' }).eq('tenant_id', sub.tenant_id);
            await supabaseAdmin.from('users').update({ monthly_message_limit: 1500, plan: 'starter' }).eq('id', sub.user_id);
        }
    }
}

module.exports = router;
