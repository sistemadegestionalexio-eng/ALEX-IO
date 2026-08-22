/**
 * planChannelGate.js
 * Decisión de negocio (18 julio 2026, ampliada el mismo día): escalera de
 * 3 niveles de canales por plan --
 *   Nivel 0 (FREE, STARTER)  -- WhatsApp (Baileys) + WebBot (Bot en tu Web).
 *   Nivel 1 (PRO)            -- + Discord, Telegram, Email.
 *   Nivel 2 (ENTERPRISE)     -- todos los conectores (Meta oficial,
 *                                ManyChat, 360dialog, LINE, Kakao,
 *                                Telnyx, TikTok).
 * Reemplaza el gate binario original (FREE vs. cualquier plan pago) --
 * antes de esto no existía ninguna restricción por plan en absoluto.
 *
 * `webbot` bajado a nivel 0 (21 agosto 2026, decisión explícita del dueño
 * -- "el tres lo dejamos gratis también"): queda gratis en cualquier plan,
 * incluido FREE. Reemplaza el nivel 2 que se le había puesto acá mismo el
 * 18 de julio -- ese cambio nunca reflejó una decisión de negocio nueva,
 * quedó así por arrastre al construir la escalera de 3 niveles.
 */

const CHANNEL_TIERS = {
    baileys: 0, whatsapp: 0, webbot: 0,
    discord: 1, telegram: 1, email: 1,
    meta: 2, manychat: 2, '360dialog': 2,
    line: 2, kakao: 2, telnyx: 2, tiktok: 2
};

// Campos de body que configuran credenciales de un canal/proveedor de un
// nivel específico. Si un tenant manda uno de estos sin tener el nivel
// correspondiente, se bloquea -- sin importar qué diga `channel`/
// `provider` (evita que alguien cree un bot "baileys" pero le cuele un
// token de otro canal en el mismo body).
const PREMIUM_FIELD_TIERS = {
    discordToken: 1,

    accessToken: 2, access_token: 2, meta_access_token: 2, metaAccessToken: 2, metaVerifyToken: 2,
    metaPhoneNumberId: 2, meta_phone_number_id: 2, phone_number_id: 2,
    d360ApiKey: 2, d360_api_key: 2, dialogApiKey: 2,
    tiktokAccessToken: 2, tiktokSellerId: 2,
    manychatToken: 2,
    redditClientId: 2, redditClientSecret: 2, redditUsername: 2, redditPassword: 2
};

// Escala local de este gate -- distinta de la de `middleware/auth.js`'s
// `requirePlan()` (que usa 4 niveles para otras features, ej. límite de
// mensajes). Acá FREE y STARTER pesan lo mismo a propósito: para efectos
// de canales, STARTER solo tiene WhatsApp igual que FREE.
function getPlanLevel(plan) {
    const p = String(plan || 'FREE').toUpperCase();
    if (p === 'PRO') return 1;
    if (p === 'ENTERPRISE') return 2;
    // FREE, STARTER, o cualquier valor no reconocido -- fail closed al
    // nivel más restrictivo (mismo criterio que el bug ya corregido de
    // requirePlan(): un plan desconocido nunca debe colar silenciosamente).
    return 0;
}

function isFreePlan(plan) {
    return (plan || 'FREE').toUpperCase() === 'FREE';
}

function getChannelTier(channel) {
    const key = String(channel || 'baileys').toLowerCase();
    // Canal no mapeado -- fail closed al nivel más alto (Enterprise) en
    // vez de dejarlo pasar por default.
    return Object.prototype.hasOwnProperty.call(CHANNEL_TIERS, key) ? CHANNEL_TIERS[key] : 2;
}

function isChannelAllowedForPlan(channel, plan) {
    return getPlanLevel(plan) >= getChannelTier(channel);
}

/**
 * Devuelve true si el body trae algún campo premium que el plan del
 * tenant no alcanza a usar (sin importar qué `channel`/`provider` diga).
 */
function hasPremiumChannelFields(body, plan) {
    if (!body) return false;
    const level = getPlanLevel(plan);
    return Object.entries(PREMIUM_FIELD_TIERS).some(([field, tier]) => {
        const v = body[field];
        return v !== undefined && v !== null && v !== '' && tier > level;
    });
}

/**
 * Middleware de Express: bloquea la request si el canal (leído de
 * req.params.channel o req.body.channel/provider) supera el nivel del
 * plan del tenant.
 */
function requireChannelPlan(getChannel) {
    return (req, res, next) => {
        const channel = typeof getChannel === 'function'
            ? getChannel(req)
            : (req.params?.channel || req.body?.channel || req.body?.provider || 'baileys');

        if (!isChannelAllowedForPlan(channel, req.tenant?.plan)) {
            return res.status(403).json({
                error: 'Este canal requiere un plan superior. Actualizá tu plan en alexio.online para activarlo.',
                code: 'INSUFFICIENT_PLAN'
            });
        }
        next();
    };
}

module.exports = {
    isFreePlan,
    getPlanLevel,
    getChannelTier,
    isChannelAllowedForPlan,
    hasPremiumChannelFields,
    requireChannelPlan,
    CHANNEL_TIERS,
    PREMIUM_FIELD_TIERS
};
