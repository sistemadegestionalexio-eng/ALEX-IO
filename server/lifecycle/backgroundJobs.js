// Background job / cron invocation, extracted from index.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
//
// This module only moves the INVOCATION of processors already defined in
// their own service files (reminderService.js, followUpAgentService.js,
// promptRefinementService.js, patternLearningService.js, cron-billing.js,
// sessionCleanup.js) — none of their underlying logic lives here.

const cron = require('node-cron');
const { redis } = require('../services/redisService');
const { withLock } = require('../utils/redisLock');
const { refreshExpiringTokens } = require('../services/metaTokenRefreshService');
const { startCronJobs } = require('../services/cron-billing');

// Correr diariamente a las 3am -- solo en la instancia principal (ver
// PROCESS_ROLE en index.js). withLock() ya protege contra duplicación si dos
// instancias "primary" corrieran a la vez, pero un standby de backup ni
// siquiera debería registrar el cron.
function registerMetaTokenRefreshCron() {
    cron.schedule('0 3 * * *', () => {
        console.log('🔄 [Cron] Verificando tokens de Meta próximos a vencer...');
        withLock(redis, 'meta_token_refresh', 3500, async () => {
            await refreshExpiringTokens();
        }).catch(err =>
            console.error('[Cron] Error en refreshExpiringTokens:', err.message)
        );
    });
}

// 17 agosto 2026: pedido explícito del dueño ("cuando vayamos teniendo
// muchos clientes esto va subir, ¿se pueden correr test diarios?") --
// corre el mismo protocolo de auditoría (alucinación/contexto, latencia,
// frustración/handoff) verificado a mano ese mismo día, todos los días a
// las 4am (después del refresh de tokens de Meta, antes de que empiece el
// tráfico real del día). TTL del lock generoso (10 min) porque el test de
// alucinación hace 3 llamadas reales secuenciales a la IA + 1 de juez.
function registerDailyStressTestCron() {
    cron.schedule('0 4 * * *', () => {
        console.log('🧪 [Cron] Corriendo test de estrés diario...');
        withLock(redis, 'daily_stress_test', 600, async () => {
            const { runDailyStressTest } = require('../services/dailyStressTestService');
            await runDailyStressTest();
        }).catch(err =>
            console.error('[Cron] Error en runDailyStressTest:', err.message)
        );
    });
}

// Arranca los 4 processors de polling que corren solo en la instancia
// principal (reminders, follow-up agent, prompt refinement, pattern
// learning) — llamado desde dentro del callback de server.listen() en
// startServer(), igual que antes de esta extracción.
function startBackgroundProcessors() {
    // Start scheduling reminders processor (polling)
    try {
        const { startReminderProcessor } = require('../services/reminderService');
        startReminderProcessor(60000);
    } catch (remErr) {
        console.error('❌ Failed to start reminder processor:', remErr.message);
    }

    // Recordatorios de pago/cobranza (ver plan en
    // elegant-pondering-babbage.md) -- mismo intervalo que el de citas.
    //
    // 3 dic 2026 (incidente Supabase "Unhealthy"/Conns Unavailable, Nano):
    // arrancaba con setInterval(60000) justo después del de citas, así que
    // las dos queries (cada una con su propio LEFT JOIN LATERAL embebido)
    // quedaban en fase para siempre y pegaban contra Postgres en el mismo
    // instante cada 60s. Los logs de Postgres mostraron "canceling
    // statement due to statement timeout" repetido en la query de
    // appointment_reminders durante esa ventana. Delay de arranque para
    // desfasarlo del de citas -- no cambia la cadencia, solo la fase.
    try {
        const { startPaymentReminderProcessor } = require('../services/paymentReminderService');
        setTimeout(() => startPaymentReminderProcessor(60000), 20000);
    } catch (payRemErr) {
        console.error('❌ Failed to start payment reminder processor:', payRemErr.message);
    }

    // 6 nov 2026 (roadmap Enterprise de citas): marca 'no-show' los turnos
    // 'pending'/'confirmed' cuyo horario ya pasó -- ver noShowService.js.
    // Cada 15 min alcanza, no es un canal de mensajería con urgencia.
    try {
        const { startNoShowProcessor } = require('../services/noShowService');
        startNoShowProcessor(15 * 60 * 1000);
    } catch (noShowErr) {
        console.error('❌ Failed to start no-show processor:', noShowErr.message);
    }

    // 17 nov 2026 (CP6): cierra las llamadas del dialer que quedaron en
    // 'initiated' sin resultado -- ver dialerReconciliationService.js.
    // Mismo intervalo que no-show, no es un canal con urgencia.
    try {
        const { startDialerReconciliationProcessor } = require('../services/dialerReconciliationService');
        startDialerReconciliationProcessor(15 * 60 * 1000);
    } catch (dialerReconErr) {
        console.error('❌ Failed to start dialer reconciliation processor:', dialerReconErr.message);
    }

    // Recordatorios de vencimiento de curso/capacitación (pedido del
    // dueño, 3 nov 2026 -- ver sql/77_COURSE_EXPIRY_REMINDERS.sql) --
    // mismo intervalo que el de pagos.
    try {
        const { startCourseReminderProcessor } = require('../services/courseReminderService');
        // 13 dic 2026: 60 s -> 5 min (ver courseReminderService.js). El offset de
// 40 s del 3 dic se mantiene: sigue desfasado de los otros reminders.
setTimeout(() => startCourseReminderProcessor(300000), 40000);
    } catch (courseRemErr) {
        console.error('❌ Failed to start course reminder processor:', courseRemErr.message);
    }

    // Start follow-up agent processor (Fase 1, upsell pago -- solo
    // corre para tenants con business_settings.followup_agent_enabled)
    try {
        const { startFollowUpProcessor } = require('../services/followUpAgentService');
        startFollowUpProcessor(6 * 60 * 60 * 1000); // cada 6 horas
    } catch (followUpErr) {
        console.error('❌ Failed to start follow-up agent processor:', followUpErr.message);
    }

    // Fase B del rediseño del wizard de prompts (core, sin gating de
    // plan/compra) -- chequeo diario barato (solo lee bot_configs), la
    // cadencia real de 7 días la decide last_prompt_refinement_check_at.
    try {
        const { startPromptRefinementProcessor } = require('../services/promptRefinementService');
        startPromptRefinementProcessor(24 * 60 * 60 * 1000); // cada 24 horas
    } catch (refinementErr) {
        console.error('❌ Failed to start prompt refinement processor:', refinementErr.message);
    }

    // 1 nov 2026: mismo motor que el refinamiento de prompt de WhatsApp
    // (arriba), extendido al guion del dialer de voz (ventas/cobranza) --
    // ver services/dialerPromptRefinementService.js. Opt-in por tenant vía
    // business_settings.dialer_{sales,collections}_refinement_enabled.
    try {
        const { startDialerPromptRefinementProcessor } = require('../services/dialerPromptRefinementService');
        startDialerPromptRefinementProcessor(24 * 60 * 60 * 1000); // cada 24 horas
    } catch (dialerRefinementErr) {
        console.error('❌ Failed to start dialer refinement processor:', dialerRefinementErr.message);
    }

    // "ALEX IO aprende de las respuestas de los clientes" -- core,
    // siempre activo, sin toggle de apagado (a pedido explícito del
    // dueño). Sintetiza patrones cada 6hs, solo para bots con
    // volumen suficiente.
    try {
        const { startPatternLearningProcessor } = require('../services/patternLearningService');
        startPatternLearningProcessor(6 * 60 * 60 * 1000); // cada 6 horas
    } catch (patternLearningErr) {
        console.error('❌ Failed to start pattern learning processor:', patternLearningErr.message);
    }

    // Contenido propio en grupos de WhatsApp (addon pago, ver CLAUDE.md
    // sección 125) -- chequea cada 30 min qué grupos ya cumplieron su
    // propio cooldown configurable (default 24hs).
    try {
        const { startWhatsAppGroupContentProcessor } = require('../services/whatsapp/whatsappGroupService');
        startWhatsAppGroupContentProcessor(30 * 60 * 1000); // cada 30 minutos
    } catch (groupContentErr) {
        console.error('❌ Failed to start WhatsApp group content processor:', groupContentErr.message);
    }

    // Export de participantes de grupo a CSV, en tandas (pedido explícito,
    // 12 sep 2026, separado del CRM) -- procesa 50 participantes por job
    // pendiente cada 10 min, para no generar un pico de actividad de golpe.
    try {
        const { startGroupCsvExportProcessor } = require('../services/whatsapp/whatsappGroupService');
        startGroupCsvExportProcessor(10 * 60 * 1000); // cada 10 minutos
    } catch (groupCsvErr) {
        console.error('❌ Failed to start WhatsApp group CSV export processor:', groupCsvErr.message);
    }

    // Moltbook (moltbook.com) desactivado 10 dic 2026 a pedido explícito del
    // dueño -- "no lo usamos, no dio resultado". Las tablas que esperaba
    // (moltbook_agent_queue, autores bloqueados) tampoco se migraron nunca
    // (ver los "¿falta correr 68_MOLTBOOK_AGENT_QUEUE.sql?" repetidos en los
    // logs), así que este processor venía reintentando cada 5 min contra
    // tablas inexistentes sin ningún resultado real. No borrado -- si se
    // quiere retomar, es descomentar este bloque (y correr esas migraciones).
    //
    // try {
    //     const { startMoltbookAgentProcessor } = require('../services/moltbookAgentService');
    //     startMoltbookAgentProcessor(5 * 60 * 1000);
    // } catch (moltbookErr) {
    //     console.error('❌ Failed to start Moltbook agent processor:', moltbookErr.message);
    // }

    // Watchdog de salud de Supabase (Fase 1, 10 dic 2026 -- incidente de Disk
    // IO Budget agotado, ver dbWatchdogService.js). Va al final a propósito:
    // pausa/reanuda los processors de arriba, así que tienen que estar ya
    // arrancados cuando esto empieza a chequear.
    try {
        const { startDbWatchdog } = require('../services/dbWatchdogService');
        startDbWatchdog();
    } catch (watchdogErr) {
        console.error('❌ Failed to start DB watchdog:', watchdogErr.message);
    }
}

// Cron de billing (expiración + reset mensual) + limpieza de sesiones stale
// de Baileys -- solo en la instancia principal, ver PROCESS_ROLE en index.js.
function startBillingAndCleanupCrons() {
    startCronJobs();

    try {
        const { startSessionCleanup } = require('../services/sessionCleanup');
        startSessionCleanup();
    } catch (e) {
        console.warn(`⚠️ [BOOT] Session cleanup init failed: ${e.message}`);
    }

    try {
        const { startDailyTelemetryFlushCron } = require('../services/observability');
        startDailyTelemetryFlushCron();
    } catch (e) {
        console.warn(`⚠️ [BOOT] Daily telemetry flush cron init failed: ${e.message}`);
    }
}

module.exports = {
    registerMetaTokenRefreshCron,
    registerDailyStressTestCron,
    startBackgroundProcessors,
    startBillingAndCleanupCrons,
};
