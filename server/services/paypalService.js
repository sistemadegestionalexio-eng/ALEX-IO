/**
 * server/services/paypalService.js
 * PayPal payment service using Orders API v2
 */

let _paypalBase = null;

const getPaypalHeaders = async () => {
    const clientId = process.env.PAYPAL_CLIENT_ID;
    const secret = process.env.PAYPAL_CLIENT_SECRET;
    if (!clientId || !secret) throw new Error('PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET no configurados.');

    const base64 = Buffer.from(`${clientId}:${secret}`).toString('base64');
    const res = await fetch(`${getBase()}/v1/oauth2/token`, {
        method: 'POST',
        headers: { Authorization: `Basic ${base64}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials'
    });
    const data = await res.json();
    if (!data.access_token) throw new Error('PayPal auth failed: ' + JSON.stringify(data));
    return { Authorization: `Bearer ${data.access_token}`, 'Content-Type': 'application/json' };
};

const getBase = () => process.env.PAYPAL_MODE === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';

class PayPalService {
    isEnabled() {
        return !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
    }

    async createOrder({ plan, amount, currency = 'USD', tenantId, email }) {
        const headers = await getPaypalHeaders();
        const res = await fetch(`${getBase()}/v2/checkout/orders`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                intent: 'CAPTURE',
                purchase_units: [{
                    amount: { currency_code: currency, value: amount.toFixed(2) },
                    description: `ALEX IO - Plan ${plan}`,
                    custom_id: JSON.stringify({ plan, tenantId: tenantId || email })
                }],
                application_context: {
                    brand_name: 'ALEX IO',
                    landing_page: 'BILLING',
                    user_action: 'PAY_NOW',
                    return_url: `${process.env.FRONTEND_URL || ''}/#/payment-success`,
                    cancel_url: `${process.env.FRONTEND_URL || ''}/#/pricing`
                }
            })
        });
        const order = await res.json();
        if (order.error || !order.id) throw new Error(order.message || 'PayPal order creation failed');
        const approveLink = order.links?.find(l => l.rel === 'approve')?.href;
        return { orderId: order.id, approveUrl: approveLink };
    }

    async captureOrder(orderId) {
        const headers = await getPaypalHeaders();
        const res = await fetch(`${getBase()}/v2/checkout/orders/${orderId}/capture`, {
            method: 'POST', headers
        });
        return res.json();
    }

    // 1 sep 2026: reemplaza el stub que siempre devolvía `true` -- nunca
    // validaba nada de verdad, así que cualquiera podía mandar un aviso de
    // pago falso a un endpoint que confiara en este método. La
    // verificación real ya existía, pero en otro archivo
    // (webhooks-billing.js's webhook de PayPal) -- se porta acá para que
    // cualquier caller tenga acceso a la misma verificación real.
    async verifyWebhookSignature(headers, body) {
        const webhookId = process.env.PAYPAL_WEBHOOK_ID;
        if (!webhookId) {
            console.warn('[PayPal] PAYPAL_WEBHOOK_ID no configurado -- no se puede verificar la firma real.');
            return false;
        }

        try {
            const authHeaders = await getPaypalHeaders();
            const res = await fetch(`${getBase()}/v1/notifications/verify-webhook-signature`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({
                    auth_algo: headers['paypal-auth-algo'],
                    cert_url: headers['paypal-cert-url'],
                    transmission_id: headers['paypal-transmission-id'],
                    transmission_sig: headers['paypal-transmission-sig'],
                    transmission_time: headers['paypal-transmission-time'],
                    webhook_id: webhookId,
                    webhook_event: body,
                }),
            });
            const verify = await res.json();
            return verify.verification_status === 'SUCCESS';
        } catch (err) {
            console.error('[PayPal] Error verificando firma real:', err.message);
            return false;
        }
    }
}

module.exports = new PayPalService();
