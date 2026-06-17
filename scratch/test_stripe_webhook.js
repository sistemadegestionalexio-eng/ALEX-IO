const crypto = require('crypto');

const TARGET_URL = 'https://alex-io-backend.onrender.com/api/webhooks/stripe';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_dummy'; 

const payload = {
    id: 'evt_test_webhook',
    object: 'event',
    type: 'checkout.session.completed',
    data: {
        object: {
            id: 'cs_test_123',
            object: 'checkout.session',
            amount_total: 4900,
            payment_intent: 'pi_test_123',
            subscription: 'sub_test_123',
            metadata: {
                tenant_id: 'test-tenant-1234', 
                user_id: 'test-user-1234',     
                type: 'subscription',
                plan: 'pro'
            }
        }
    }
};

const payloadString = JSON.stringify(payload);

function generateStripeSignature(payloadStr, secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const payloadToSign = `${timestamp}.${payloadStr}`;
    const signature = crypto.createHmac('sha256', secret).update(payloadToSign).digest('hex');
    return `t=${timestamp},v1=${signature}`;
}

const signature = generateStripeSignature(payloadString, STRIPE_WEBHOOK_SECRET);

async function runTest() {
    console.log(`🚀 Enviando webhook simulado de Stripe a: ${TARGET_URL}`);
    try {
        const response = await fetch(TARGET_URL, {
            method: 'POST',
            body: payloadString,
            headers: {
                'Content-Type': 'application/json',
                'Stripe-Signature': signature
            }
        });
        const responseText = await response.text();
        console.log(`✅ Resultado del Webhook: ${response.status}`);
        console.log(`💬 Respuesta:`, responseText);
    } catch (error) {
        console.error(`❌ Error de red:`, error.message);
    }
}

runTest();
