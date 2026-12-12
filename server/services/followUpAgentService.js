/**
 * server/services/followUpAgentService.js
 *
 * Orquestador del Agente de Seguimiento (refactor de estructura, cero
 * cambio de comportamiento) -- importa los módulos cohesivos de
 * server/services/followUp/ y expone exactamente el mismo
 * module.exports que tenía este archivo antes de dividirse. Ningún
 * caller externo debe notar el cambio, ni un solo nombre exportado
 * cambió.
 *
 * `processFollowUps()` construye las caches compartidas (sessionCache,
 * templateCache, rulesByTenant) UNA SOLA VEZ por corrida y las pasa por
 * parámetro a cada checkXxx() -- optimización real de performance,
 * preservada exactamente igual que en el archivo original.
 */
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');

const {
    RULES,
    OVERRIDABLE_RULE_KEYS,
    getRulesByTenant,
    rulesFor,
    loosestBound,
    getEnabledTenantIds,
    getAllTenantIdsForDailySummary,
    draftFollowUpMessage,
    logCampaignJob,
    getTemplateConfig,
    isLeadFollowUpOptedOut,
    buildTemplateComponents,
    sendFollowUp,
    getCompanyName,
    classifyChurnRisk
} = require('./followUp/followUpHelpers');

const { enqueueApproval, resolveApprovalById } = require('./followUp/followUpApproval');

const {
    checkLeadEngagement,
    checkSpecialDates,
    checkCrossSell,
    checkReviewRequest,
    checkRenewalAlert
} = require('./followUp/followUpSalesChecks');

const {
    checkAppointmentFollowUp,
    checkPeriodicControls
} = require('./followUp/followUpAppointmentChecks');

const {
    checkStaleEscalation,
    checkDailySummary,
    checkChurnIntent,
    checkPostConsultCheckIn,
    getFunnelSuggestion,
    isBaileysDisconnected
} = require('./followUp/followUpSensitiveChecks');

async function processFollowUps() {
    return withLock(redis, 'followup_agent_processor', 300, async () => {
        // 3 agosto 2026: el resumen diario corre para TODOS los tenants
        // (email interno al dueño, no addon) -- se ejecuta ANTES del early
        // return de abajo para que siga corriendo incluso si nadie tiene el
        // Agente de Seguimiento contratado todavía.
        const summaryTenantIds = await getAllTenantIdsForDailySummary();
        if (summaryTenantIds.length > 0) {
            const summaryRules = await getRulesByTenant(summaryTenantIds);
            await checkDailySummary(summaryTenantIds, new Map(), summaryRules)
                .catch(e => console.error('[FollowUpAgent] Error en resumen diario global:', e.message));
        }

        const tenantIds = await getEnabledTenantIds();
        if (tenantIds.length === 0) return; // nadie contrató el upsell todavía

        const sessionCache = new Map();
        const templateCache = new Map();
        // Una sola lectura de overrides por ciclo -- 2 agosto 2026, ver
        // CLAUDE.md sección 90/91 -- en vez de que cada check() consulte
        // business_settings.followup_rules_overrides por su cuenta.
        const rulesByTenant = await getRulesByTenant(tenantIds);
        console.log(`[FollowUpAgent] Procesando ${tenantIds.length} tenant(s) con el agente habilitado...`);

        await checkLeadEngagement(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkAppointmentFollowUp(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkStaleEscalation(tenantIds, sessionCache, rulesByTenant);

        // Fase 2 (11 julio 2026)
        await checkSpecialDates(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkPeriodicControls(tenantIds, sessionCache, templateCache);
        await checkCrossSell(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkReviewRequest(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkRenewalAlert(tenantIds, sessionCache, templateCache, rulesByTenant);

        // Fase 3 (11 julio 2026)
        await checkChurnIntent(tenantIds, sessionCache, rulesByTenant);
        await checkPostConsultCheckIn(tenantIds, sessionCache, templateCache, rulesByTenant);
    });
}

let pollingInterval = null;
function startFollowUpProcessor(intervalMs = 6 * 60 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        processFollowUps().catch(e => console.error('[FollowUpAgent] Error en ciclo de procesamiento:', e.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[FollowUpAgent] Procesador de seguimiento iniciado (intervalo: ${intervalMs}ms)`);
}

function stopFollowUpProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[FollowUpAgent] Procesador de seguimiento detenido');
    }
}

module.exports = {
    processFollowUps,
    startFollowUpProcessor,
    stopFollowUpProcessor,
    // sendFollowUp se exporta de verdad (no solo bajo _internal) porque
    // server/routes/followupApproval.js lo reusa al resolver un click de
    // aprobar -- así respeta la misma lógica de ventana de 24hs/template
    // en vez de reimplementar el envío.
    sendFollowUp,
    // Compartida entre el flujo público por email (followupApproval.js) y
    // el flujo autenticado del dashboard (followupDashboard.js).
    resolveApprovalById,
    // Usados por followupDashboard.js para mostrar/guardar los overrides
    // de timing por tenant (2 agosto 2026).
    getRulesByTenant,
    RULES,
    OVERRIDABLE_RULE_KEYS,
    // 21 agosto 2026: reusados por campaignQueueService.js para que las
    // campañas de Growth también respeten el catálogo de templates ya
    // configurado por tenant en vez de mandar siempre texto libre fuera
    // de la ventana de 24hs (ver informe de sesión, hallazgo de Campañas).
    getTemplateConfig,
    buildTemplateComponents,
    // Exportado para testing con mocks, no para uso externo normal
    _internal: {
        checkLeadEngagement, checkAppointmentFollowUp, checkStaleEscalation, checkDailySummary,
        checkSpecialDates, checkPeriodicControls, checkCrossSell, checkReviewRequest, checkRenewalAlert,
        checkChurnIntent, checkPostConsultCheckIn, classifyChurnRisk, enqueueApproval,
        draftFollowUpMessage, sendFollowUp, getTemplateConfig, buildTemplateComponents, RULES,
        getRulesByTenant, rulesFor, loosestBound, OVERRIDABLE_RULE_KEYS,
        getAllTenantIdsForDailySummary, getFunnelSuggestion, isBaileysDisconnected
    }
};
