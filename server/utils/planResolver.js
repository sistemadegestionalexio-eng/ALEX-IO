/**
 * server/utils/planResolver.js
 *
 * Fuente única de verdad para "¿qué plan tiene este tenant en runtime?".
 *
 * Hallazgo del 13 julio 2026: el plan vivía en dos lugares desincronizados
 * -- `public.users.plan` (lo que SuperAdmin realmente actualiza vía
 * /set-plan y /apply-promo) y `user_metadata.plan` de Supabase Auth (lo
 * que terminaba en req.tenant.plan, vía buildToken() en index.js y el
 * branch de Supabase en middleware/auth.js). SuperAdmin nunca tocaba el
 * segundo, así que "subir de plan" a un tenant no le desbloqueaba nada
 * gateado por req.tenant.plan (mi hasAddon(), requirePlan, etc.) -- solo
 * le cambiaba el límite de mensajes.
 *
 * Fix: `public.users.plan` pasa a ser la única fuente real. Se normaliza
 * a mayúscula acá mismo (no en cada callsite) porque hay filas viejas
 * escritas en minúscula por /set-plan y /apply-promo antes de este fix --
 * no hace falta una migración de backfill, alcanza con normalizar en el
 * punto de lectura.
 */

/**
 * @param {Object} db - cliente de supabase (admin o normal)
 * @param {string} userId
 * @param {boolean} isAdmin - true si es el email de SuperAdmin configurado
 * @returns {Promise<string>} 'FREE' | 'STARTER' | 'PRO' | 'ENTERPRISE'
 */
async function resolveTenantPlan(db, userId, isAdmin) {
    if (isAdmin) return 'ENTERPRISE';

    try {
        const { data } = await db
            .from('users')
            .select('plan')
            .eq('id', userId)
            .maybeSingle();

        return (data?.plan || 'FREE').toString().toUpperCase();
    } catch (err) {
        console.warn('[planResolver] No se pudo leer el plan real, usando FREE:', err.message);
        return 'FREE';
    }
}

module.exports = { resolveTenantPlan };
