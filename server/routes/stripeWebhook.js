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
    //
    // 18 nov 2026 (A18, tanda 1): este catch es la única red de
    // seguridad de TODAS las escrituras de processStripeEvent() -- antes
    // ninguna chequeaba `error`, así que un fallo de Postgrest (RLS,
    // columna, constraint) nunca tiraba y este catch nunca corría: un
    // cliente pagaba, el crédito/plan/estado no se aplicaba, y el log
    // decía éxito igual. Ahora cada escritura tira si `error` viene
    // seteado, y acá se loguea el detalle real completo.
    processStripeEvent(event).catch(err => {
        console.error(`❌ Error processing Stripe event ${event.type}:`, {
            message: err?.message,
            code:    err?.code,
            details: err?.details,
            hint:    err?.hint,
            stack:   err?.stack
        });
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

        // 18 nov 2026 (A18, tanda 1): ninguna de las escrituras de abajo
        // chequeaba `error` -- el cliente de Supabase no tira excepción
        // ante un error de Postgrest (RLS, columna, constraint), devuelve
        // {data, error} normalmente. Esta función ya corre dentro de un
        // `processStripeEvent(event).catch(err => console.error(...))` en
        // el handler de la ruta (ver abajo), así que alcanza con tirar el
        // error -- ya hay un catch real esperándolo, solo faltaba que el
        // código se enterara de que algo había fallado.

        // Log payment in DB
        const { error: paymentInsertErr } = await supabaseAdmin.from('payments').insert({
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
        if (paymentInsertErr) throw paymentInsertErr;

        if (metadata.type === 'subscription' && metadata.plan) {
            const { error: tenantPlanErr } = await supabaseAdmin.from('tenants').update({ plan: metadata.plan }).eq('tenant_id', tenantId);
            if (tenantPlanErr) throw tenantPlanErr;

            const limit = metadata.plan === 'pro' ? 15000 : (metadata.plan === 'enterprise' ? 40000 : 1500);
            const { error: userLimitErr } = await supabaseAdmin.from('users').update({ monthly_message_limit: limit, plan: metadata.plan }).eq('id', userId);
            if (userLimitErr) throw userLimitErr;

            // Create or update subscription record
            const { error: subUpsertErr } = await supabaseAdmin.from('subscriptions').upsert({
                tenant_id: tenantId,
                user_id: userId,
                plan: metadata.plan,
                provider: 'stripe',
                provider_sub_id: subscription,
                status: 'active'
            }, { onConflict: 'provider_sub_id' });
            if (subUpsertErr) throw subUpsertErr;

        } else if (metadata.type === 'campaign_credits') {
            const credits = parseInt(metadata.credits || 0);
            if (credits > 0) {
                const { data: user } = await supabaseAdmin.from('users').select('campaign_credits_balance').eq('id', userId).single();
                const newBalance = (user?.campaign_credits_balance || 0) + credits;
                const { error: creditsErr } = await supabaseAdmin.from('users').update({ campaign_credits_balance: newBalance }).eq('id', userId);
                if (creditsErr) throw creditsErr;
            }
        } else if (metadata.type === 'closer_campaign_pass') {
            // Pase de campaña Closer -- pago flat de $19, no créditos por
            // lead (sección 128, CLAUDE.md).
            const { data: bs } = await supabaseAdmin.from('business_settings').select('closer_paid_campaign_credits').eq('tenant_id', tenantId).maybeSingle();
            const { error: closerPassErr } = await supabaseAdmin.from('business_settings').upsert(
                { tenant_id: tenantId, closer_paid_campaign_credits: (bs?.closer_paid_campaign_credits || 0) + 1 },
                { onConflict: 'tenant_id' }
            );
            if (closerPassErr) throw closerPassErr;
        } else if (metadata.type === 'whatsapp_overage_topup') {
            // 20 oct 2026 (ver sql/65_WHATSAPP_OVERAGE_BILLING.sql): acredita
            // el monto real pagado como saldo en dólares -- no "créditos"
            // de mensajes, la tarifa por mensaje varía por país.
            const amountUsd = stripeObject.amount_total / 100;
            const { data: user } = await supabaseAdmin.from('users').select('whatsapp_overage_balance_usd').eq('id', userId).single();
            const newBalance = Number(user?.whatsapp_overage_balance_usd || 0) + amountUsd;
            const { error: overageErr } = await supabaseAdmin.from('users').update({ whatsapp_overage_balance_usd: newBalance }).eq('id', userId);
            if (overageErr) throw overageErr;
        } else if (metadata.type === 'addon_webchat') {
            const { error: webchatEnableErr } = await supabaseAdmin.from('users').update({ webchat_enabled: true }).eq('id', userId);
            if (webchatEnableErr) throw webchatEnableErr;

            const { error: webchatSubErr } = await supabaseAdmin.from('subscriptions').upsert({
                tenant_id: tenantId,
                user_id: userId,
                plan: 'webchat_addon',
                addon_webchat: true,
                provider: 'stripe',
                provider_sub_id: subscription,
                status: 'active'
            }, { onConflict: 'provider_sub_id' });
            if (webchatSubErr) throw webchatSubErr;
        }
    }

    if (type === 'invoice.payment_succeeded') {
        const { subscription, lines } = stripeObject;
        if (!subscription) return;

        const { data: sub } = await supabaseAdmin.from('subscriptions').select('*').eq('provider_sub_id', subscription).single();
        if (!sub) return;

        const periodStart = lines.data[0]?.period?.start ? new Date(lines.data[0].period.start * 1000).toISOString() : new Date().toISOString();
        const periodEnd = lines.data[0]?.period?.end ? new Date(lines.data[0].period.end * 1000).toISOString() : new Date(Date.now() + 30*24*60*60*1000).toISOString();

        const { error: periodUpdateErr } = await supabaseAdmin.from('subscriptions').update({
            current_period_start: periodStart,
            current_period_end: periodEnd,
            status: 'active'
        }).eq('provider_sub_id', subscription);
        if (periodUpdateErr) throw periodUpdateErr;

        if (!sub.addon_webchat && sub.user_id) {
            // Reset monthly limit for main plans
            const limit = sub.plan === 'pro' ? 15000 : (sub.plan === 'enterprise' ? 40000 : 1500);
            const { error: resetLimitErr } = await supabaseAdmin.from('users').update({ monthly_message_limit: limit }).eq('id', sub.user_id);
            if (resetLimitErr) throw resetLimitErr;
        }
    }

    if (type === 'invoice.payment_failed') {
        const { subscription } = stripeObject;
        if (!subscription) return;
        const { error: pastDueErr } = await supabaseAdmin.from('subscriptions').update({ status: 'past_due' }).eq('provider_sub_id', subscription);
        if (pastDueErr) throw pastDueErr;
    }

    if (type === 'customer.subscription.deleted') {
        const { id } = stripeObject;
        const { data: sub } = await supabaseAdmin.from('subscriptions').select('*').eq('provider_sub_id', id).single();
        if (!sub) return;

        const { error: cancelErr } = await supabaseAdmin.from('subscriptions').update({ status: 'cancelled' }).eq('provider_sub_id', id);
        if (cancelErr) throw cancelErr;

        if (sub.addon_webchat) {
            const { error: webchatDisableErr } = await supabaseAdmin.from('users').update({ webchat_enabled: false }).eq('id', sub.user_id);
            if (webchatDisableErr) throw webchatDisableErr;
        } else {
            const { error: tenantStarterErr } = await supabaseAdmin.from('tenants').update({ plan: 'starter' }).eq('tenant_id', sub.tenant_id);
            if (tenantStarterErr) throw tenantStarterErr;
            const { error: userStarterErr } = await supabaseAdmin.from('users').update({ monthly_message_limit: 1500, plan: 'starter' }).eq('id', sub.user_id);
            if (userStarterErr) throw userStarterErr;
        }
    }
}

module.exports = router;
// 18 nov 2026 (A18, tanda 1): expuesto solo para tests -- permite
// invocar processStripeEvent() directo con un event fabricado, sin
// tener que fraguar una firma real de Stripe.
module.exports.__testables = { processStripeEvent };
