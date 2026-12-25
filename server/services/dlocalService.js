/**
 * server/services/dlocalService.js
 *
 * dLocal GO -- NO es la misma API que dLocal Payments "normal"
 * (api.dlocal.com). dLocal Go es un producto distinto con su propio
 * dashboard (dashboard.dlocalgo.com), su propia base URL (api.dlocalgo.com),
 * y un esquema de autenticación distinto (un solo header Bearer en vez de
 * X-Login/X-Trans-Key + firma HMAC con fecha). Confirmado el 25 dic 2026
 * contra docs.dlocalgo.com después de ver el dashboard real del dueño --
 * la primera versión de este archivo apuntaba por error a la API
 * equivocada (dLocal "normal").
 *
 * Docs: docs.dlocalgo.com -- "Environments and API Keys", "Create a
 * payment", "Retrieve a payment", "Notifications".
 *
 * 25 dic 2026: la moneda se deja siempre en USD (mismo precio que PayPal,
 * `realPlan.price_monthly`) -- este proyecto no tiene precios en moneda
 * local por país (solo price_usd y price_ars, ver config/plans.js), y
 * convertir con un tipo de cambio inventado hubiera arriesgado cobrar de
 * más o de menos sin que nadie lo pueda validar hoy. Confirmar con un
 * pago real de prueba en sandbox si el país elegido acepta USD antes de
 * ofrecerlo como default para producción.
 */
'use strict';

const crypto = require('crypto');
const { safeCompareHex } = require('../utils/safeCompare');

function baseUrl() {
    return process.env.DLOCAL_GO_MODE === 'live'
        ? 'https://api.dlocalgo.com'
        : 'https://api-sbx.dlocalgo.com';
}

function isEnabled() {
    return !!(process.env.DLOCAL_GO_API_KEY && process.env.DLOCAL_GO_SECRET_KEY);
}

// dLocal Go no usa HMAC en el request saliente (a diferencia de dLocal
// Payments) -- un único header Bearer con "API_KEY:SECRET_KEY" (docs.dlocalgo.com
// /integration-api/get-started/environments-and-api-keys.md).
function authHeader() {
    return `Bearer ${process.env.DLOCAL_GO_API_KEY}:${process.env.DLOCAL_GO_SECRET_KEY}`;
}

/**
 * Crea un pago -- el cliente va a `redirect_url` para elegir y completar
 * su método local en LATAM, y vuelve a `success_url`/`back_url`.
 */
async function createPayment({ plan, amount, country, tenantId, email, name, document, orderId }) {
    if (!isEnabled()) throw new Error('dLocal Go no está configurado (faltan DLOCAL_GO_API_KEY/DLOCAL_GO_SECRET_KEY).');
    if (!document) throw new Error('document (identificación fiscal del pagador) es requerido para dLocal Go.');

    const order_id    = orderId || `ALEXIO_${tenantId}_${plan}_${Date.now()}`;
    const backendUrl  = process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
    const frontendUrl = process.env.FRONTEND_URL || 'https://app.alexio.online';

    const body = JSON.stringify({
        currency: 'USD',
        amount: Number(amount),
        country,
        order_id,
        description: `ALEX IO - Plan ${plan}`,
        payer: { name, email, document },
        notification_url: `${backendUrl}/api/payments/dlocal/webhook`,
        success_url: `${frontendUrl}/dashboard?billing=success`,
        back_url: `${frontendUrl}/dashboard?billing=cancel`,
    });

    const res  = await fetch(`${baseUrl()}/v1/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': authHeader() },
        body,
    });
    const data = await res.json();

    if (!res.ok || !data.id) {
        throw new Error(data.message || data.error_message || `dLocal Go payment creation failed (HTTP ${res.status})`);
    }
    if (!data.redirect_url) {
        throw new Error('dLocal Go no devolvió redirect_url en la respuesta.');
    }
    return { paymentId: data.id, redirectUrl: data.redirect_url, orderId: order_id };
}

/**
 * dLocal Go manda el webhook con SOLO { payment_id } -- hay que consultar
 * el estado real con esta llamada (docs.dlocalgo.com/.../retrieve-a-payment.md).
 */
async function getPayment(paymentId) {
    if (!isEnabled()) throw new Error('dLocal Go no está configurado.');
    const res  = await fetch(`${baseUrl()}/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { 'Authorization': authHeader() },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || `dLocal Go error consultando el pago (HTTP ${res.status})`);
    return data;
}

/**
 * Verifica la notificación (webhook) de dLocal Go. Firma = HMAC-SHA256
 * con la SECRET_KEY sobre (API_KEY + body crudo), en hex -- header
 * "Authorization: V2-HMAC-SHA256, Signature: <hex>". La doc de dLocal Go
 * no documenta ningún header de fecha/timestamp para esta notificación
 * (a diferencia de dLocal Payments), así que no hay protección anti-replay
 * de nuestro lado más allá de la idempotencia por payment_id en la tabla
 * `payments` (ver activatePlan en webhooks-billing.js).
 */
function verifyNotificationSignature(headersIn, rawBody) {
    const apiKey = process.env.DLOCAL_GO_API_KEY;
    const secret = process.env.DLOCAL_GO_SECRET_KEY;
    if (!apiKey || !secret) return false;

    const receivedAuth = headersIn['authorization'];
    if (!receivedAuth) return false;

    const match = /Signature:\s*([a-f0-9]+)/i.exec(receivedAuth);
    if (!match) return false;
    const receivedHex = match[1].toLowerCase();

    const expectedHex = crypto.createHmac('sha256', secret).update(`${apiKey}${rawBody}`, 'utf-8').digest('hex');

    return safeCompareHex(receivedHex, expectedHex);
}

module.exports = { isEnabled, createPayment, getPayment, verifyNotificationSignature };
