/**
 * server/utils/teamResolver.js
 *
 * Multi-usuario por tenant (ver CLAUDE.md): resuelve a qué tenant
 * pertenece de verdad un usuario autenticado -- si es un miembro de
 * equipo invitado (fila activa en `team_members`), su `tenantId` real es
 * el del dueño que lo invitó, no su propio `auth.users.id`. Mismo patrón
 * defensivo que `planResolver.js`: fail-safe a "no es miembro de nadie,
 * es su propio tenant" ante cualquier error -- nunca fail-open hacia el
 * tenant de otra persona.
 */

/**
 * @param {Object} db - cliente de supabase (admin o normal)
 * @param {string} userId - auth.users.id del usuario ya autenticado
 * @returns {Promise<{tenantId: string, isTeamMember: boolean}>}
 */
async function resolveEffectiveTenantId(db, userId) {
    try {
        const { data } = await db
            .from('team_members')
            .select('tenant_id')
            .eq('user_id', userId)
            .eq('status', 'active')
            .maybeSingle();

        if (data) return { tenantId: data.tenant_id, isTeamMember: true };
    } catch (err) {
        console.warn('[teamResolver] No se pudo resolver team_members, tratando como dueño:', err.message);
    }

    return { tenantId: userId, isTeamMember: false };
}

module.exports = { resolveEffectiveTenantId };
