/**
 * server/services/dlocalService.js
 *
 * dLocal Payments API -- flujo REDIRECT (checkout hosteado por dLocal,
 * misma idea que paypalService.js: se crea el pago acá y se redirige al
 * cliente a una URL para que elija y complete su método local en LATAM).
 *
 * Docs: docs.dlocal.com -- "Create a payment", "Payins Security"
 * (generate-signature), "Receive notifications".
 *
 * 25 dic 2026: la moneda se deja siempre en USD (mismo precio que PayPal,
 * `realPlan.price_monthly`) -- dLocal admite procesar en moneda local por
 * país (ej. MXN, ARS, COP), pero este proyecto no tiene un precio en esas
 * monedas (solo price_usd y price_ars, ver config/plans.js), y convertir
 * con un tipo de cambio inventado hubiera arriesgado cobrar de más o de
 * menos sin que nadie lo pueda validar hoy. Confirmar con un pago real de
 * prueba en sandbox si el país elegido acepta USD antes de ofrecerlo como
 * default para producción.
 */
'use strict';

const crypto = require('crypto');
const { safeCompareHex } = require('../utils/safeCompare');

const DLOCAL_BASE = 'https://api.dlocal.com';

function isEnabled() {
    return !!(process.env.DLOCAL_LOGIN && process.env.DLOCAL_TRANS_KEY && process.env.DLOCAL_SECRET_KEY);
}

// HMAC-SHA256 con la SECRET_KEY (no la TRANS_KEY) sobre LOGIN + X-Date +
// body crudo, concatenados sin separador -- docs.dlocal.com/docs/generate-signature.md.
// El X-Date usado para firmar debe ser el MISMO string que viaja en el
// header X-Date (no una fecha recalculada después).
function buildAuthHeaders(rawBody) {
    const login  = process.env.DLOCAL_LOGIN;
    const secret = process.env.DLOCAL_SECRET_KEY;
    const xDate  = new Date().toISOString();
    const message = `${login}${xDate}${rawBody}`;
    const signatureHex = crypto.createHmac('sha256', secret).update(message, 'utf-8').digest('hex');

    return {
        'Content-Type':  'application/json',
        'X-Date':        xDate,
        'X-Login':       login,
        'X-Trans-Key':   process.env.DLOCAL_TRANS_KEY,
        'X-Version':     '2.1',
        'User-Agent':    'ALEXIO/1.0',
        'Authorization': `V2-HMAC-SHA256, Signature: ${signatureHex}`,
    };
}

/**
 * Crea un pago con payment_method_flow=REDIRECT -- el cliente elige su
 * método local en la página hosteada de dLocal y vuelve a `callback_url`.
 * No se fija `payment_method_id`: ese campo solo es obligatorio en el
 * flujo DIRECT (confirmado contra el schema de /reference/create-a-payment).
 */
async function createPayment({ plan, amount, country, tenantId, email, name, document, orderId }) {
    if (!isEnabled()) throw new Error('dLocal no está configurado (faltan DLOCAL_LOGIN/DLOCAL_TRANS_KEY/DLOCAL_SECRET_KEY).');
    if (!country) throw new Error('country es requerido para dLocal.');
    if (!document) throw new Error('document (identificación fiscal del pagador) es requerido para dLocal.');

    const order_id    = orderId || `ALEXIO_${tenantId}_${plan}_${Date.now()}`;
    const backendUrl  = process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
    const frontendUrl = process.env.FRONTEND_URL || 'https://app.alexio.online';

    const body = JSON.stringify({
        amount: Number(amount),
        currency: 'USD',
        country,
        payment_method_flow: 'REDIRECT',
        payer: { name, email, document },
        order_id,
        description: `ALEX IO - Plan ${plan}`,
        notification_url: `${backendUrl}/api/payments/dlocal/webhook`,
        callback_url: `${frontendUrl}/dashboard?billing=success`,
    });

    const res  = await fetch(`${DLOCAL_BASE}/payments`, { method: 'POST', headers: buildAuthHeaders(body), body });
    const data = await res.json();

    if (!res.ok || !data.id) {
        throw new Error(data.message || data.error_message || `dLocal payment creation failed (HTTP ${res.status})`);
    }
    if (!data.redirect_url) {
        throw new Error('dLocal no devolvió redirect_url en la respuesta.');
    }
    return { paymentId: data.id, redirectUrl: data.redirect_url, orderId: order_id };
}

/**
 * Verifica la notificación (webhook) de dLocal -- misma fórmula de firma
 * que las requests salientes, calculada sobre X-Login + el X-Date QUE
 * VIENE EN LA NOTIFICACIÓN (no uno nuevo) + el body crudo tal cual llegó.
 * docs.dlocal.com/docs/receive-notifications.md no lista explícitamente
 * los headers de la notificación -- se asume la misma convención
 * (Authorization / X-Date) que el resto de la Payins Security.
 */
function verifyNotificationSignature(headersIn, rawBody) {
    const secret = process.env.DLOCAL_SECRET_KEY;
    const login  = process.env.DLOCAL_LOGIN;
    if (!secret || !login) return false;

    const receivedAuth = headersIn['authorization'];
    const xDate         = headersIn['x-date'];
    if (!receivedAuth || !xDate) return false;

    const match = /Signature:\s*([a-f0-9]+)/i.exec(receivedAuth);
    if (!match) return false;
    const receivedHex = match[1].toLowerCase();

    const message     = `${login}${xDate}${rawBody}`;
    const expectedHex = crypto.createHmac('sha256', secret).update(message, 'utf-8').digest('hex');

    return safeCompareHex(receivedHex, expectedHex);
}

module.exports = { isEnabled, createPayment, verifyNotificationSignature };
