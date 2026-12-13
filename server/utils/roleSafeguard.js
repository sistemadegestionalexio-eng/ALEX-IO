/**
 * roleSafeguard.js — el rol que viene de Supabase Auth no puede conceder
 * privilegios de plataforma.
 *
 * `user_metadata` lo puede escribir el propio usuario (`auth.updateUser({
 * data })`): quien se ponga `role: 'SUPERADMIN'` ahí no puede terminar con un
 * token de superadmin. `app_metadata` sí es solo del servidor, pero migrar
 * todos los roles (PARTNER, TENANT, TEAM_MEMBER) a `app_metadata` es otro
 * trabajo: acá se corta lo único que escala.
 *
 * El camino legítimo a SUPERADMIN sigue siendo la lista de emails del
 * servidor (ADMIN_EMAILS), que no la controla el usuario.
 */

const ROLES_PRIVILEGIADOS = new Set(['SUPERADMIN']);

/**
 * Rol efectivo a partir del metadata del usuario y del chequeo de servidor.
 * Nunca devuelve un rol privilegiado si `isAdmin` es falso.
 */
function rolEfectivo(metadataRole, isAdmin) {
    if (isAdmin) return 'SUPERADMIN';
    const rol = String(metadataRole || 'OWNER').trim().toUpperCase();
    if (ROLES_PRIVILEGIADOS.has(rol)) return 'OWNER';
    return rol;
}

module.exports = { rolEfectivo, ROLES_PRIVILEGIADOS };
