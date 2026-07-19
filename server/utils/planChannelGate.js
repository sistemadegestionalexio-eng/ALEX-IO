/**
 * planChannelGate.js
 * Decisión de negocio (18 julio 2026): el plan FREE solo tiene acceso a
 * WhatsApp (Baileys). Cualquier otro canal (Meta oficial, ManyChat,
 * 360dialog, Telegram, LINE, Discord, Kakao, Telnyx, TikTok) requiere un
 * plan pago (STARTER o superior). Antes de esto no existía ninguna
 * restricción por plan en la activación de canales -- un tenant FREE
 * podía activar exactamente los mismos canales que uno Enterprise.
 */

const FREE_ALLOWED_CHANNELS = new Set(['baileys', 'whatsapp']);

// Campos de body que configuran credenciales de un canal/proveedor premium.
// Si un tenant FREE los manda (en POST /bots o PUT /bots/:id), se bloquea
// sin importar qué diga `channel`/`provider` -- evita que alguien cree un
// bot "baileys" pero le cuele un token de otro canal en el mismo body.
const PREMIUM_CHANNEL_FIELDS = [
    'accessToken', 'access_token', 'meta_access_token', 'metaAccessToken', 'metaVerifyToken',
    'metaPhoneNumberId', 'meta_phone_number_id', 'phone_number_id',
    'd360ApiKey', 'd360_api_key', 'dialogApiKey',
    'discordToken',
    'tiktokAccessToken', 'tiktokSellerId',
    'manychatToken',
    'redditClientId', 'redditClientSecret', 'redditUsername', 'redditPassword'
];

function isFreePlan(plan) {
    return (plan || 'FREE').toUpperCase() === 'FREE';
}

function isChannelAllowedForPlan(channel, plan) {
    if (!isFreePlan(plan)) return true;
    return FREE_ALLOWED_CHANNELS.has(String(channel || 'baileys').toLowerCase());
}

function hasPremiumChannelFields(body) {
    if (!body) return false;
    return PREMIUM_CHANNEL_FIELDS.some(f => body[f] !== undefined && body[f] !== null && body[f] !== '');
}

/**
 * Middleware de Express: bloquea la request si el tenant es FREE y el
 * canal (leído de req.params.channel o req.body.channel/provider) no es
 * WhatsApp/Baileys.
 */
function requireChannelPlan(getChannel) {
    return (req, res, next) => {
        const channel = typeof getChannel === 'function'
            ? getChannel(req)
            : (req.params?.channel || req.body?.channel || req.body?.provider || 'baileys');

        if (!isChannelAllowedForPlan(channel, req.tenant?.plan)) {
            return res.status(403).json({
                error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
                code: 'INSUFFICIENT_PLAN'
            });
        }
        next();
    };
}

module.exports = {
    isFreePlan,
    isChannelAllowedForPlan,
    hasPremiumChannelFields,
    requireChannelPlan,
    FREE_ALLOWED_CHANNELS,
    PREMIUM_CHANNEL_FIELDS
};
