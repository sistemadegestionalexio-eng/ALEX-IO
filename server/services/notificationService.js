/**
 * server/services/notificationService.js
 *
 * Campana de notificaciones del dashboard (1 sep 2026) -- helper
 * compartido para los 3 productores reales: aprendizaje continuo
 * (patternLearningService.js), resumen diario de seguimiento
 * (followUpAgentService.js), y campañas de Growth finalizadas
 * (campaignQueueService.js). Genérica a propósito (campo `type` libre)
 * para poder sumar más productores después sin tocar el esquema.
 *
 * Fire-and-forget en la creación (setImmediate, mismo patrón que
 * aiCostTracker.trackAIUsage()) -- una notificación nunca debe bloquear
 * ni romper el flujo real que la dispara.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const db = () => supabaseAdmin || supabase;

/**
 * @param {Object} params
 * @param {string} params.tenantId
 * @param {'pattern_learned'|'followup_digest'|'campaign_finished'|string} params.type
 * @param {string} params.title
 * @param {string} params.message
 * @param {string} [params.link] - ruta del dashboard a la que navega al hacer click
 */
function createNotification({ tenantId, type, title, message, link }) {
    if (!tenantId || !type || !title || !message) return;

    setImmediate(async () => {
        try {
            const { error } = await db().from('dashboard_notifications').insert({
                tenant_id: tenantId,
                type,
                title,
                message,
                link: link || null
            });
            if (error) {
                console.warn('[Notifications] No se pudo crear la notificación (no bloquea el flujo real):', error.message);
            }
        } catch (e) {
            console.warn('[Notifications] Error inesperado creando la notificación:', e.message);
        }
    });
}

async function listNotifications(tenantId, { limit = 20 } = {}) {
    const { data, error } = await db()
        .from('dashboard_notifications')
        .select('id, type, title, message, link, read_at, created_at')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(limit);

    if (error) throw error;
    return data || [];
}

async function getUnreadCount(tenantId) {
    const { count, error } = await db()
        .from('dashboard_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .is('read_at', null);

    if (error) throw error;
    return count || 0;
}

async function markAsRead(tenantId, notificationId) {
    const { error } = await db()
        .from('dashboard_notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('id', notificationId)
        .eq('tenant_id', tenantId); // no dejar marcar como leída una notificación de otro tenant

    if (error) throw error;
}

async function markAllAsRead(tenantId) {
    const { error } = await db()
        .from('dashboard_notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .is('read_at', null);

    if (error) throw error;
}

module.exports = { createNotification, listNotifications, getUnreadCount, markAsRead, markAllAsRead };
