const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const { supabaseAdmin } = require('../services/supabaseClient');
const PLANS = require('../config/plans');
const { safeCompareHex, isTimestampFresh } = require('../utils/safeCompare');

const MP_ACCESS_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN;
const MP_SECRET = process.env.MERCADOPAGO_WEBHOOK_SECRET;

router.post('/', async (req, res) => {
    // Acknowledge immediately as MP requires fast 200 OK
    res.json({ received: true });

    const xSignature = req.headers['x-signature'];
    const xRequestId = req.headers['x-request-id'];

    if (!xSignature || !xRequestId || !MP_SECRET) {
        console.warn('⚠️ Webhook MercadoPago ignorado: falta firma o secreto no configurado.');
        return;
    }

    try {
        // Parse signature parts
        const parts = xSignature.split(',').reduce((acc, part) => {
            const [key, value] = part.split('=');
            acc[key.trim()] = value.trim();
            return acc;
        }, {});

        const ts = parts['ts'];
        const v1 = parts['v1'];

        const { type, 'data.id': queryDataId } = req.query;
        const dataId = queryDataId || req.body?.data?.id;

        // 19 julio 2026: fail-open real -- si el header x-signature venía
        // presente pero con formato inválido (sin `ts=`/`v1=` parseables,
        // ej. `x-signature: foo=bar`), este chequeo se saltaba entero en
        // silencio y el webhook se procesaba igual sin validar nada.
        // Ahora, si no se puede armar la validación completa (falta
        // ts/v1/dataId), se rechaza -- MercadoPago siempre manda el header
        // en el formato `ts=...,v1=...` en un webhook real, así que faltar
        // cualquiera de los 3 es señal de spoofing, no un caso legítimo.
        // Nota: el `res.json({received:true})` de la línea 12 ya mandó la
        // respuesta (patrón "ack inmediato" que pide MercadoPago) -- un
        // `res.status(403)` acá abajo tiraría "Cannot set headers after
        // they are sent" (bug pre-existente, no introducido por este fix).
        // Lo que sí importa para la seguridad es el `return` -- corta la
        // ejecución antes de `processPayment`/`processSubscription`.
        if (!ts || !v1 || !dataId) {
            console.error('❌ MercadoPago Webhook: firma con formato inválido o dataId ausente, rechazado.');
            return;
        }

        // 17 oct 2026 (auditoría de seguridad): mismo chequeo de frescura
        // de timestamp ya aplicado en webhooks-billing.js/mercadopagoWebhook.js
        // -- rechaza una notificación real pero vieja, reenviada por un
        // atacante que la interceptó.
        if (!isTimestampFresh(ts)) {
            console.error('❌ MercadoPago Webhook: timestamp vencido (posible replay), rechazado.');
            return;
        }

        const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
        const hmac = crypto.createHmac('sha256', MP_SECRET).update(manifest).digest('hex');
        if (!safeCompareHex(v1, hmac)) {
            console.error('❌ MercadoPago Webhook: Firma HMAC inválida. Intento de fraude.');
            return;
        }

        if (type === 'payment' && dataId) {
            await processPayment(dataId);
        } else if (type === 'subscription_preapproval' && dataId) {
            await processSubscription(dataId);
        } else if (req.body?.action === 'payment.created') {
            await processPayment(dataId);
        }
    } catch (err) {
        console.error('❌ Error processing MercadoPago webhook:', err.message);
    }
});

async function processPayment(paymentId) {
    if (!supabaseAdmin) return;
    
    // Validate with MP API
    try {
        const mpRes = await axios.get(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
            headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
        });

        const payment = mpRes.data;
        if (payment.status !== 'approved') return;

        // Check idempotency
        const { data: existing } = await supabaseAdmin.from('payments').select('id').eq('provider_payment_id', paymentId).single();
        if (existing) return; // Already processed

        const metadata = payment.metadata || {};
        const tenantId = metadata.tenant_id;
        const userId = metadata.user_id;
        if (!tenantId || !userId) return;

        // 17 oct 2026 (auditoría de seguridad): consumo atómico del cupón,
        // solo ahora que el pago está confirmado (status === 'approved',
        // ya chequeado arriba) y resuelto a un tenant/usuario real --
        // nunca bloquea la activación del resto del flujo si falla.
        if (metadata.coupon_id) {
            try {
                const { data: consumed, error: consumeErr } = await supabaseAdmin.rpc('consume_discount_code', {
                    p_code_id: metadata.coupon_id,
                    p_tenant_id: tenantId,
                    p_plan_key: metadata.plan || 'starter',
                    p_amount_saved: metadata.coupon_amount_saved || 0,
                    p_payment_ref: String(paymentId),
                });
                if (consumeErr) {
                    console.warn('⚠️ MP processPayment: consume_discount_code falló:', consumeErr.message);
                } else if (consumed === false) {
                    console.warn(`⚠️ MP processPayment: cupón ${metadata.coupon_id} agotado/inactivo al confirmar el pago -- se sigue igual.`);
                }
            } catch (couponErr) {
                console.warn('⚠️ MP processPayment: error llamando a consume_discount_code:', couponErr.message);
            }
        }

        // 2 sep 2026: metadata.credits puede ser 'closer_pass' (no numérico,
        // el pase de campaña Closer de $19) -- parseInt('closer_pass') da
        // NaN, que rompería la columna entera credits_added. Se normaliza
        // acá antes del insert.
        const creditsAddedForLog = metadata.type === 'closer_campaign_pass'
            ? 1
            : (metadata.credits && !isNaN(parseInt(metadata.credits)) ? parseInt(metadata.credits) : 0);

        // 18 nov 2026 (A18, tanda 1): ninguna de las escrituras de abajo
        // chequeaba `error` -- mismo patrón que stripeWebhook.js. Ambas
        // funciones de este archivo ya tienen un try/catch real
        // envolviéndolas (ver el catch de más abajo); tirar el error acá
        // alcanza para que llegue a ese catch, donde ahora se loguea el
        // detalle completo (antes solo `err.message`).

        // Log payment
        const { error: paymentInsertErr } = await supabaseAdmin.from('payments').insert({
            tenant_id: tenantId,
            user_id: userId,
            provider: 'mercadopago',
            provider_payment_id: paymentId,
            type: metadata.type || 'unknown',
            amount_usd: payment.transaction_amount, // Consider FX or save local currency
            credits_added: creditsAddedForLog,
            plan_activated: metadata.plan || null,
            status: 'completed'
        });
        if (paymentInsertErr) throw paymentInsertErr;

        if (metadata.type === 'campaign_credits') {
            const credits = parseInt(metadata.credits || 0);
            if (credits > 0) {
                const { data: user } = await supabaseAdmin.from('users').select('campaign_credits_balance').eq('id', userId).single();
                const newBalance = (user?.campaign_credits_balance || 0) + credits;
                const { error: creditsErr } = await supabaseAdmin.from('users').update({ campaign_credits_balance: newBalance }).eq('id', userId);
                if (creditsErr) throw creditsErr;
            }
        } else if (metadata.type === 'closer_campaign_pass') {
            // Pase de campaña Closer -- pago flat, no créditos por lead
            // (sección 128, CLAUDE.md). Consumido de a 1 por POST /broadcast
            // en leadsAndBroadcast.js una vez que el tenant supera su tope
            // gratis de 2.000 leads.
            const { data: bs } = await supabaseAdmin.from('business_settings').select('closer_paid_campaign_credits').eq('tenant_id', tenantId).maybeSingle();
            const { error: closerPassErr } = await supabaseAdmin.from('business_settings').upsert(
                { tenant_id: tenantId, closer_paid_campaign_credits: (bs?.closer_paid_campaign_credits || 0) + 1 },
                { onConflict: 'tenant_id' }
            );
            if (closerPassErr) throw closerPassErr;
        } else if (metadata.type === 'subscription' && metadata.plan) {
            // First time sub via checkout
            const { error: tenantPlanErr } = await supabaseAdmin.from('tenants').update({ plan: metadata.plan }).eq('tenant_id', tenantId);
            if (tenantPlanErr) throw tenantPlanErr;
            // 1 sep 2026: los límites hardcodeados acá no coincidían con los
            // reales ($39/$147/$297, 1500/15000/40000) -- ahora salen de
            // config/plans.js, la única fuente real del proyecto.
            const realPlan = PLANS.getPlan(metadata.plan);
            const limit = realPlan ? realPlan.max_messages_monthly : PLANS.STARTER.max_messages_monthly;
            const { error: userLimitErr } = await supabaseAdmin.from('users').update({ monthly_message_limit: limit, plan: metadata.plan }).eq('id', userId);
            if (userLimitErr) throw userLimitErr;

            // 1 sep 2026: esta URL nunca generaba comisión de afiliado --
            // mismo motor real (commissionEngine.js) ya conectado en
            // webhooks-billing.js. El paymentId ya es único por transacción,
            // sirve tal cual como invoiceId para el dedup anti-fraude.
            try {
                const { markReferralConverted, generateCommission } = require('../services/commissionEngine');
                await markReferralConverted({ tenantId });
                await generateCommission({
                    tenantId,
                    invoiceId: String(paymentId),
                    subscriptionId: null,
                    amount: realPlan ? realPlan.price_monthly : PLANS.STARTER.price_monthly,
                    currency: 'USD',
                    billingProvider: 'mercadopago'
                });
            } catch (commErr) {
                console.error('❌ MP processPayment: error generando comisión de afiliado:', commErr.message);
            }
        } else if (metadata.type === 'addon_webchat') {
            const { error: webchatErr } = await supabaseAdmin.from('users').update({ webchat_enabled: true }).eq('id', userId);
            if (webchatErr) throw webchatErr;
        }

    } catch (err) {
        console.error('❌ MP processPayment Error:', {
            message: err?.message,
            code:    err?.code,
            details: err?.details,
            hint:    err?.hint,
            stack:   err?.stack
        });
    }
}

async function processSubscription(preapprovalId) {
    if (!supabaseAdmin) return;
    try {
        const mpRes = await axios.get(`https://api.mercadopago.com/preapproval/${preapprovalId}`, {
            headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
        });

        const sub = mpRes.data;
        const status = sub.status === 'authorized' ? 'active' : (sub.status === 'cancelled' ? 'cancelled' : 'past_due');
        
        // Metadata usually in reason or external_reference if not directly in preapproval
        const tenantId = sub.external_reference; // Ensure we send tenant_id in external_reference
        if (!tenantId) return;

        // Try to find existing
        const { data: existingSub } = await supabaseAdmin.from('subscriptions').select('*').eq('provider_sub_id', preapprovalId).single();
        
        if (existingSub) {
            const { error: subUpdateErr } = await supabaseAdmin.from('subscriptions').update({
                status,
                current_period_start: sub.auto_recurring?.start_date,
                current_period_end: sub.auto_recurring?.end_date,
            }).eq('provider_sub_id', preapprovalId);
            if (subUpdateErr) throw subUpdateErr;

            if (status === 'cancelled') {
                if (existingSub.addon_webchat) {
                    const { error: webchatDisableErr } = await supabaseAdmin.from('users').update({ webchat_enabled: false }).eq('id', existingSub.user_id);
                    if (webchatDisableErr) throw webchatDisableErr;
                } else {
                    const { error: tenantStarterErr } = await supabaseAdmin.from('tenants').update({ plan: 'starter' }).eq('tenant_id', tenantId);
                    if (tenantStarterErr) throw tenantStarterErr;
                    const { error: userStarterErr } = await supabaseAdmin.from('users').update({ monthly_message_limit: PLANS.STARTER.max_messages_monthly, plan: 'starter' }).eq('id', existingSub.user_id);
                    if (userStarterErr) throw userStarterErr;

                    try {
                        const { handleChurn } = require('../services/commissionEngine');
                        await handleChurn({ tenantId, subscriptionId: preapprovalId });
                    } catch (churnErr) {
                        console.error('❌ MP processSubscription: error marcando churn:', churnErr.message);
                    }
                }
            }
        }

    } catch (err) {
        console.error('❌ MP processSubscription Error:', {
            message: err?.message,
            code:    err?.code,
            details: err?.details,
            hint:    err?.hint,
            stack:   err?.stack
        });
    }
}

module.exports = router;
// 18 nov 2026 (A18, tanda 1): expuesto solo para tests.
module.exports.__testables = { processPayment, processSubscription };
