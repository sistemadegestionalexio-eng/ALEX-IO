/**
 * server/services/addonAccess.js
 *
 * Chequeo compartido de "¿este tenant tiene derecho a usar tal addon
 * pago?" -- mismo patrón para todos los addons (seguimiento, campañas,
 * los que vengan después): Enterprise lo tiene incluido siempre
 * (diferenciador de venta del tier más caro, CLAUDE.md sección 11), el
 * resto necesita el flag de compra específico en `business_settings`,
 * prendido a mano por el SuperAdmin hasta que exista billing de addons
 * automatizado.
 *
 * Antes esta misma lógica estaba duplicada en followupDashboard.js; se
 * extrajo acá al agregar el segundo addon (campañas, 13 julio 2026) para
 * no repetirla una tercera vez.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const { resolveTenantPlan } = require('../utils/planResolver');

const db = () => supabaseAdmin || supabase;

/**
 * @param {Object} req - request autenticado (req.tenant.id / req.tenant.role)
 * @param {string} column - nombre de la columna booleana en business_settings
 *                           (ej. 'followup_agent_purchased', 'campaigns_purchased')
 */
async function hasAddon(req, column) {
    // 17 julio 2026: usaba req.tenant?.plan (el plan cacheado en el JWT al
    // momento del login) -- si SuperAdmin sube de plan a un tenant DESPUÉS
    // de que ese tenant ya inició sesión, el token sigue diciendo el plan
    // viejo hasta que expira (24hs) o el tenant hace logout/login de
    // nuevo. Mismo bug ya documentado y arreglado para req.tenant.plan en
    // sí (sección 27, planResolver.js) -- acá faltaba aplicar el mismo
    // fix: leer el plan REAL de la base en cada chequeo, no confiar en el
    // JWT. SuperAdmin (role, no plan -- su propio tenantId es el string
    // especial 'tenant_superadmin', no un UUID real de `users`) sigue
    // teniendo acceso completo por su rol, sin pasar por esta consulta.
    if (req.tenant?.role === 'SUPERADMIN') return true;

    const realPlan = await resolveTenantPlan(db(), req.tenant.id, false);
    if (realPlan === 'ENTERPRISE') return true;

    const { data } = await db()
        .from('business_settings')
        .select(column)
        .eq('tenant_id', req.tenant.id)
        .maybeSingle();

    return !!data?.[column];
}

/**
 * Mismo chequeo que hasAddon(), pero a partir de un tenantId crudo en vez
 * de un req autenticado -- hace falta para rutas donde el que llama NO
 * es el dueño del negocio logueado (ej. un alumno del tutor de idiomas,
 * ver middleware/studentAuth.js), así que no existe req.tenant.
 */
async function hasAddonForTenant(tenantId, column) {
    if (!tenantId) return false;
    const realPlan = await resolveTenantPlan(db(), tenantId, false);
    if (realPlan === 'ENTERPRISE') return true;

    const { data } = await db()
        .from('business_settings')
        .select(column)
        .eq('tenant_id', tenantId)
        .maybeSingle();

    return !!data?.[column];
}

module.exports = { hasAddon, hasAddonForTenant };
