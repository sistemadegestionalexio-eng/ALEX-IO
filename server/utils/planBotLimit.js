/**
 * planBotLimit.js
 * Decisión de negocio (20 julio 2026): límite de CANTIDAD de bots por
 * plan -- FREE/STARTER 1 bot, PRO 3, ENTERPRISE 5. Hasta ahora el plan
 * solo limitaba mensajes/conversaciones, nunca cantidad de bots (ver
 * CLAUDE.md sección 36 -- "el dueño confirmó que el plan limita
 * mensajes/conversaciones, no cantidad de bots", decisión revertida
 * explícitamente por el dueño). Un bot = una fila en `whatsapp_sessions`
 * (constraint UNIQUE(instance_id), confirmado vía upsert onConflict en
 * whatsappSaas.js) -- contar filas por tenant_id es contar bots reales.
 */

const BOT_LIMITS = { FREE: 1, STARTER: 1, PRO: 3, ENTERPRISE: 5 };

function getBotLimit(plan) {
    const p = String(plan || 'FREE').toUpperCase();
    // Fail closed al límite más restrictivo para un plan desconocido o en
    // otro casing (filas legacy) -- mismo criterio ya usado en
    // planChannelGate.js/requirePlan().
    return Object.prototype.hasOwnProperty.call(BOT_LIMITS, p) ? BOT_LIMITS[p] : 1;
}

/** Cuenta los bots reales (filas de whatsapp_sessions) de un tenant. */
async function countTenantBots(db, tenantId) {
    const { count, error } = await db
        .from('whatsapp_sessions')
        .select('instance_id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId);
    if (error) throw error;
    return count || 0;
}

module.exports = { BOT_LIMITS, getBotLimit, countTenantBots };
