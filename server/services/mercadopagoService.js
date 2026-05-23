/**
 * server/services/mercadopagoService.js
 * MercadoPago payment service for LATAM market
 */

let _mp = null;

const getMP = () => {
    if (!_mp) {
        const key = process.env.MERCADOPAGO_ACCESS_TOKEN;
        if (!key) throw new Error('MERCADOPAGO_ACCESS_TOKEN no configurado.');
        const { MercadoPagoConfig, Preference, Payment } = require('mercadopago');
        _mp = new MercadoPagoConfig({ accessToken: key });
    }
    return _mp;
};

class MercadoPagoService {
    isEnabled() {
        return !!process.env.MERCADOPAGO_ACCESS_TOKEN;
    }

    async createPreference({ email, plan, tenantId, amount, currency = 'ARS', backUrls }) {
        const { MercadoPagoConfig, Preference } = require('mercadopago');
        const client = getMP();
        const preference = new Preference(client);

        const PLAN_LABELS = {
            starter: 'ALEX IO - Plan Starter',
            pro:     'ALEX IO - Plan Pro',
            enterprise: 'ALEX IO - Plan Enterprise',
        };

        const result = await preference.create({
            body: {
                items: [{
                    id: plan,
                    title: PLAN_LABELS[plan] || `ALEX IO - Plan ${plan}`,
                    quantity: 1,
                    unit_price: amount,
                    currency_id: currency,
                }],
                payer: { email },
                metadata: { plan, tenantId, platform: 'ALEX_IO' },
                back_urls: backUrls || {
                    success: `${process.env.FRONTEND_URL || ''}/#/payment-success`,
                    failure: `${process.env.FRONTEND_URL || ''}/#/pricing`,
                    pending: `${process.env.FRONTEND_URL || ''}/#/payment-pending`,
                },
                auto_return: 'approved',
                notification_url: `${process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || ''}/api/payments/mercadopago/webhook`,
                statement_descriptor: 'ALEXIO',
            }
        });

        return result;
    }

    async getPayment(paymentId) {
        const { MercadoPagoConfig, Payment } = require('mercadopago');
        const client = getMP();
        const payment = new Payment(client);
        return await payment.get({ id: paymentId });
    }

    // Validate webhook signature
    validateWebhook(req) {
        const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
        if (!secret) return true; // Skip validation if no secret configured
        
        const xSignature = req.headers['x-signature'];
        const xRequestId = req.headers['x-request-id'];
        if (!xSignature) return false;
        
        const crypto = require('crypto');
        const [tsPart, v1Part] = xSignature.split(',');
        const ts = tsPart?.split('=')[1];
        const v1 = v1Part?.split('=')[1];
        
        const manifest = `id:${req.query['data.id']};request-id:${xRequestId};ts:${ts};`;
        const hmac = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
        
        return hmac === v1;
    }
}

module.exports = new MercadoPagoService();
