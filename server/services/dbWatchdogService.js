// Watchdog de salud de Supabase -- Fase 1 del pedido del dueño (10 dic 2026,
// incidente de Disk IO Budget agotado): un bot que chequea la base 24/7 y,
// ante errores sostenidos, "repara" lo único que el código de la app puede
// reparar -- dejar de martillarla. No puede arreglar un límite de infra de
// Supabase (eso lo resuelve "Upgrade compute" o que el budget se recargue
// solo); lo que sí hace es parar los processors de fondo que vimos
// reintentando en loop contra una base ya degradada (reminders, no-show,
// dialer reconciliation, contenido/CSV de grupos de WhatsApp) para no
// empeorar las cosas, avisar por el mismo canal de on-call que ya existe
// (pager.js, con su propio cooldown anti-spam de 5 min), y reanudarlos solo
// cuando la base vuelve a responder normal.
//
// Fase 2 (failover de lectura/escritura a Neon mientras Supabase está caído)
// queda pendiente a propósito -- necesita que Neon ya exista, y un diseño de
// reconciliación para no terminar con datos divergentes entre las dos bases
// (split-brain) si se escribe en Neon mientras Supabase se recupera solo.
const { supabase, isSupabaseEnabled } = require('./supabaseClient');
const { sendPagerAlert } = require('../utils/pager');

const CHECK_INTERVAL_MS = Number(process.env.DB_WATCHDOG_INTERVAL_MS || 30000);
const CHECK_TIMEOUT_MS = Number(process.env.DB_WATCHDOG_TIMEOUT_MS || 8000);
const FAILURES_TO_PAUSE = 3;
const SUCCESSES_TO_RESUME = 3;

// Processors de fondo que este watchdog puede pausar/reanudar -- los mismos
// que aparecieron reintentando en loop contra Supabase caído en los logs del
// incidente de hoy. require() perezoso adentro de pause/resume para que un
// servicio renombrado/roto no tumbe al watchdog mismo.
const MANAGED_PROCESSORS = [
    { name: 'reminder', modulePath: '../services/reminderService', stopFn: 'stopReminderProcessor', startFn: 'startReminderProcessor', intervalMs: 60000 },
    { name: 'paymentReminder', modulePath: '../services/paymentReminderService', stopFn: 'stopPaymentReminderProcessor', startFn: 'startPaymentReminderProcessor', intervalMs: 60000 },
    { name: 'courseReminder', modulePath: '../services/courseReminderService', stopFn: 'stopCourseReminderProcessor', startFn: 'startCourseReminderProcessor', intervalMs: 60000 },
    { name: 'noShow', modulePath: '../services/noShowService', stopFn: 'stopNoShowProcessor', startFn: 'startNoShowProcessor', intervalMs: 15 * 60 * 1000 },
    { name: 'dialerReconciliation', modulePath: '../services/dialerReconciliationService', stopFn: 'stopDialerReconciliationProcessor', startFn: 'startDialerReconciliationProcessor', intervalMs: 15 * 60 * 1000 },
    { name: 'whatsappGroupContent', modulePath: '../services/whatsapp/whatsappGroupService', stopFn: 'stopWhatsAppGroupContentProcessor', startFn: 'startWhatsAppGroupContentProcessor', intervalMs: 30 * 60 * 1000 },
    { name: 'whatsappGroupCsvExport', modulePath: '../services/whatsapp/whatsappGroupService', stopFn: 'stopGroupCsvExportProcessor', startFn: 'startGroupCsvExportProcessor', intervalMs: 10 * 60 * 1000 },
];

let consecutiveFailures = 0;
let consecutiveSuccesses = 0;
let isPaused = false;
let watchdogInterval = null;
let started = false;

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('DB_WATCHDOG_TIMEOUT')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Chequeo liviano: una sola fila de una tabla chica y conocida, con timeout
 * corto. No importa el dato en sí -- lo único que importa es si Supabase
 * responde a tiempo o no.
 */
async function checkHealth() {
    if (!isSupabaseEnabled) return true; // nada que vigilar -- Supabase apagado a propósito
    try {
        const { error } = await withTimeout(
            supabase.from('business_settings').select('tenant_id').limit(1),
            CHECK_TIMEOUT_MS,
        );
        if (error) throw error;
        return true;
    } catch (err) {
        console.warn(`[DbWatchdog] chequeo de salud falló: ${err.message}`);
        return false;
    }
}

function pauseManagedProcessors() {
    for (const p of MANAGED_PROCESSORS) {
        try {
            const mod = require(p.modulePath);
            mod[p.stopFn]?.();
        } catch (err) {
            console.error(`[DbWatchdog] no pude pausar ${p.name}: ${err.message}`);
        }
    }
}

function resumeManagedProcessors() {
    for (const p of MANAGED_PROCESSORS) {
        try {
            const mod = require(p.modulePath);
            mod[p.startFn]?.(p.intervalMs);
        } catch (err) {
            console.error(`[DbWatchdog] no pude reanudar ${p.name}: ${err.message}`);
        }
    }
}

async function tick() {
    const healthy = await checkHealth();

    if (healthy) {
        consecutiveFailures = 0;
        consecutiveSuccesses += 1;
        if (isPaused && consecutiveSuccesses >= SUCCESSES_TO_RESUME) {
            isPaused = false;
            resumeManagedProcessors();
            console.log('[DbWatchdog] ✅ Supabase recuperado -- processors de fondo reanudados.');
            await sendPagerAlert(
                'DB Watchdog: Recuperado',
                '✅ Supabase volvió a responder normal -- se reanudaron los processors de fondo que se habían pausado.',
                'INFO',
            );
        }
        return;
    }

    consecutiveSuccesses = 0;
    consecutiveFailures += 1;

    if (!isPaused && consecutiveFailures >= FAILURES_TO_PAUSE) {
        isPaused = true;
        pauseManagedProcessors();
        console.error(`[DbWatchdog] 🚨 Supabase degradado (${consecutiveFailures} chequeos seguidos fallaron) -- processors de fondo pausados.`);
        await sendPagerAlert(
            'DB Watchdog: Supabase degradado',
            `🚨 ${consecutiveFailures} chequeos de salud seguidos fallaron -- se pausaron los processors de fondo (reminders, no-show, dialer reconciliation, grupos de WhatsApp) para no seguir cargando una base ya degradada. Revisá Supabase (Disk IO Budget / errores de conexión).`,
            'CRITICAL',
        );
    }
}

function startDbWatchdog(intervalMs = CHECK_INTERVAL_MS) {
    if (started) return;
    started = true;
    watchdogInterval = setInterval(() => {
        tick().catch((err) => console.error(`[DbWatchdog] el tick crasheó: ${err.message}`));
    }, intervalMs);
    watchdogInterval.unref?.();
    console.log(`[DbWatchdog] iniciado -- chequea cada ${intervalMs}ms, pausa tras ${FAILURES_TO_PAUSE} fallos seguidos, reanuda tras ${SUCCESSES_TO_RESUME} éxitos seguidos.`);
}

function stopDbWatchdog() {
    if (watchdogInterval) {
        clearInterval(watchdogInterval);
        watchdogInterval = null;
    }
    started = false;
}

module.exports = { startDbWatchdog, stopDbWatchdog, checkHealth, tick };
