/**
 * ALEX IO SaaS - Plan Definitions & Quotas
 * Source of truth for Stripe mapping and runtime limit enforcement.
 *
 * 1 sep 2026: este archivo ya tenía los números correctos ($39/$147/$297,
 * 1500/15000/40000) pero nunca se importaba desde ningún lado -- cada uno
 * de los 3 sistemas de pago (billingRoutes.js, webhooks-billing.js,
 * payments.js) tenía su PROPIA copia hardcodeada, cada una con un número
 * distinto. Se convierte en la fuente única real: agregado `price_ars`
 * (usado por MercadoPago) y `getPlan()` para no repetir en cada caller la
 * normalización de casing (el resto del proyecto usa indistintamente
 * 'pro'/'PRO' según el archivo).
 *
 * 21 octubre 2026: se retira el campo `stripe_price_id` -- confirmado con
 * grep que nunca se leyó en ningún lado (`getPlan(x).stripe_price_id` no
 * aparece en todo el proyecto). Desde la sección 127, el checkout real de
 * Stripe (`routes/billingRoutes.js`) arma el precio en el momento con
 * `price_data`/`price_monthly`, sin depender de ningún Price ID precreado
 * -- las variables `STRIPE_PRICE_STARTER/PRO/ENTERPRISE` que alimentaban
 * este campo muerto quedan sin uso real (ver `.env.example`).
 */
const PLANS = {
    STARTER: {
        id: 'STARTER',
        name: 'Starter / Piloto',
        price_monthly: 39,
        price_ars: 39000,
        max_bots: 1,
        max_messages_monthly: 3000,
        features: ['basic_ai', 'whatsapp_broadcast']
    },
    PRO: {
        id: 'PRO',
        name: 'Professional / Growth',
        price_monthly: 147,
        price_ars: 147000,
        max_bots: 5,
        max_messages_monthly: 30000,
        features: ['rag_knowledge', 'whatsapp_broadcast', 'crm_sync', 'voice_ai']
    },
    ENTERPRISE: {
        id: 'ENTERPRISE',
        name: 'Enterprise / Scale',
        price_monthly: 297,
        price_ars: 297000,
        max_bots: 20,
        max_messages_monthly: 50000,
        features: ['rag_knowledge', 'whatsapp_broadcast', 'crm_sync', 'voice_ai', 'audit_logs', 'dedicated_redis', 'priority_support']
    }
};

/** Lookup case-insensitive -- 'pro', 'PRO' y 'Pro' devuelven lo mismo. */
function getPlan(key) {
    return PLANS[String(key || '').toUpperCase()] || null;
}

module.exports = PLANS;
module.exports.getPlan = getPlan;
