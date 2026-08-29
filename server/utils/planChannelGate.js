/**
 * planChannelGate.js
 * Decisión de negocio (18 julio 2026, ampliada el mismo día): escalera de
 * canales por plan --
 *   Nivel 0 (FREE, STARTER)  -- WhatsApp (Baileys) + WebBot (Bot en tu Web).
 *   Nivel 1 (STARTER+)       -- + YCloud (WhatsApp Business App Coexistence).
 *   Nivel 2 (PRO)            -- + Discord, Telegram, Email.
 *   Nivel 3 (ENTERPRISE)     -- todos los conectores (Meta oficial,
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
 *
 * 24 agosto 2026: se agrega un nivel nuevo (1) para YCloud -- hasta acá
 * FREE y STARTER compartían el mismo nivel (0), sin ninguna forma de
 * distinguirlos para gating de canales. YCloud es gratis/sin verificación
 * de Meta, pero el dueño decidió reservarlo para STARTER en adelante (no
 * regalarlo también en FREE, a diferencia de Baileys/WebBot). El resto de
 * los canales (Discord/Telegram/Email, y los de Enterprise) conservan
 * exactamente el mismo comportamiento real -- solo se corrió su número de
 * nivel un lugar para hacerle espacio a STARTER en el medio; la
 * comparación `nivel_plan >= nivel_canal` sigue dando igual para todos.
 */

const CHANNEL_TIERS = {
    baileys: 0, whatsapp: 0, webbot: 0,
    ycloud: 1,
    discord: 2, telegram: 2, email: 2, zernio: 2,
    meta: 3, manychat: 3, '360dialog': 3,
    line: 3, kakao: 3, telnyx: 3, tiktok: 3
};

// Campos de body que configuran credenciales de un canal/proveedor de un
// nivel específico. Si un tenant manda uno de estos sin tener el nivel
// correspondiente, se bloquea -- sin importar qué diga `channel`/
// `provider` (evita que alguien cree un bot "baileys" pero le cuele un
// token de otro canal en el mismo body).
// 24 agosto 2026: números corridos un nivel (igual que CHANNEL_TIERS de
// arriba) para hacerle lugar a STARTER -- discordToken sigue exigiendo el
// mismo plan real (PRO), el resto sigue exigiendo Enterprise real, ninguno
// cambió de comportamiento, solo de número interno.
const PREMIUM_FIELD_TIERS = {
    discordToken: 2,

    accessToken: 3, access_token: 3, meta_access_token: 3, metaAccessToken: 3, metaVerifyToken: 3,
    metaPhoneNumberId: 3, meta_phone_number_id: 3, phone_number_id: 3,
    d360ApiKey: 3, d360_api_key: 3, dialogApiKey: 3,
    tiktokAccessToken: 3, tiktokSellerId: 3,
    manychatToken: 3,
    redditClientId: 3, redditClientSecret: 3, redditUsername: 3, redditPassword: 3
};

// Escala local de este gate -- distinta de la de `middleware/auth.js`'s
// `requirePlan()` (que usa su propia escala de 4 niveles para otras
// features, ej. límite de mensajes -- coincide en cantidad de niveles pero
// son escalas independientes, no compartir el número entre archivos).
function getPlanLevel(plan) {
    const p = String(plan || 'FREE').toUpperCase();
    if (p === 'STARTER') return 1;
    if (p === 'PRO') return 2;
    if (p === 'ENTERPRISE') return 3;
    // FREE, o cualquier valor no reconocido -- fail closed al nivel más
    // restrictivo (mismo criterio que el bug ya corregido de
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
    return Object.prototype.hasOwnProperty.call(CHANNEL_TIERS, key) ? CHANNEL_TIERS[key] : 3;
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
