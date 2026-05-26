/**
 * ALEX IO SaaS - Plan Definitions & Quotas
 * Source of truth for Stripe mapping and runtime limit enforcement.
 */
const PLANS = {
    STARTER: {
        id: 'STARTER',
        name: 'Starter / Piloto',
        price_monthly: 39,
        max_bots: 1,
        max_messages_monthly: 1500,
        features: ['basic_ai', 'whatsapp_broadcast'],
        stripe_price_id: process.env.STRIPE_PRICE_STARTER || 'price_starter_default'
    },
    PRO: {
        id: 'PRO',
        name: 'Professional / Growth',
        price_monthly: 147,
        max_bots: 5,
        max_messages_monthly: 15000,
        features: ['rag_knowledge', 'whatsapp_broadcast', 'crm_sync', 'voice_ai'],
        stripe_price_id: process.env.STRIPE_PRICE_PRO || 'price_pro_default'
    },
    ENTERPRISE: {
        id: 'ENTERPRISE',
        name: 'Enterprise / Scale',
        price_monthly: 297,
        max_bots: 20,
        max_messages_monthly: 40000,
        features: ['rag_knowledge', 'whatsapp_broadcast', 'crm_sync', 'voice_ai', 'audit_logs', 'dedicated_redis', 'priority_support'],
        stripe_price_id: process.env.STRIPE_PRICE_ENTERPRISE || 'price_enterprise_default'
    }
};

module.exports = PLANS;
