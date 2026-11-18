/**
 * tests/supabaseWriteErrorGuard.test.js — A18/A19, guardia de regresión
 * (18 nov 2026, pedido explícito del dueño: "agregá un test guardia que
 * falle si aparece un .insert/.update/.upsert/.rpc cuyo resultado se
 * descarte sin chequear error. Si no, esto vuelve solo." -- y después,
 * para A19: "Incluye utils/ en el test guardia, que hoy solo escanea
 * los 4 buckets de negocio.").
 *
 * No es un linter de proyecto completo (no hace falta un parser AST) --
 * escanea SOLO los archivos de los buckets que cubrieron A18 (cobros/
 * campañas/citas/costos) y A19 (utils/, logs de auditoría) y marca como
 * violación cualquier `.insert(`/`.update(`/`.upsert(`/`.rpc(` sobre un
 * cliente de Supabase (detectado por un `.from(` cerca, o por el
 * identificador del cliente para `.rpc(`) cuya statement no destructura
 * `error` en ninguna línea cercana hacia atrás.
 *
 * Heurística deliberadamente simple (regex/line-scan, no AST) -- igual
 * criterio que usó el audit manual: "¿hay un `error` referenciado cerca
 * de este call, o el resultado se tira directo?".
 *
 * ESTADO POR RAMA: este archivo se escribió en fix/A18-tanda1-claude y
 * viaja a cada rama hermana (tanda 2, tanda 3, A19) SIN mergear las
 * demás -- así que en cualquier rama individual, los arreglos de las
 * OTRAS ramas todavía no están presentes. Por eso cobros, campañas y
 * citas están en SKIP_LIST en esta rama (A19): no es que estén rotos de
 * verdad, es que esta rama no incluye esos commits. Solo utils/ (lo que
 * arregló A19) y costos (ya en `main` desde antes de A19, por eso SÍ se
 * puede verificar acá) se chequean de verdad.
 *
 * CUANDO SE MERGEN TODAS LAS RAMAS JUNTAS: hay que sacar TODAS las
 * entradas de SKIP_LIST -- en ese punto los 4 buckets + utils/ deberían
 * estar reales y simultáneamente limpios, y el test deja de necesitar
 * ninguna excepción. El test de "skip list vieja" de abajo ayuda a
 * detectar ESO (una entrada sin violación real detrás), pero no puede
 * distinguir "ya se arregló" de "está en otra rama sin mergear" -- esa
 * parte queda en manos de quien mergea.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER_ROOT = path.join(__dirname, '..');

// ── Los 4 buckets que cubrió la auditoría de A18 -- NO se escanea nada
//    fuera de esta lista (el guardia es regresión dirigida, no un audit
//    nuevo de archivos que nadie revisó todavía). ──────────────────────
const COBROS_FILES = [
    'routes/stripeWebhook.js',
    'routes/mercadopagoWebhook.js',
    'routes/webhooks-billing.js',
    'routes/superadmin/billingRoutes.js',
    'services/cron-billing.js',
    'services/commissionEngine.js',
    'services/dialerAgentService.js',
    'services/paymentReminderService.js',
];

const CAMPANAS_FILES = [
    'services/campaignQueueService.js',
    'services/dialerQueueService.js',
    'services/dialerConversationRelayService.js',
    'services/followUp/followUpHelpers.js',
    'services/followUp/followUpApproval.js',
    'services/followUp/followUpSalesChecks.js',
    'services/followUp/followUpSensitiveChecks.js',
    'routes/saas/campaignRoutes.js',
    'routes/saas/dialerRoutes.js',
];

const CITAS_FILES = [
    'services/appointmentService.js',
    'services/reminderService.js',
    'services/courseReminderService.js',
    'services/noShowService.js',
    'services/followUp/followUpAppointmentChecks.js',
];

const COSTOS_FILES = [
    'services/aiCostTracker.js',
];

// A19: logs de auditoría en utils/ (+ sus 2 copias en routes/, mismo
// bug, no viven en utils/ pero son parte del mismo pedido del dueño).
// Arreglados en esta rama -- deben dar CERO violaciones.
const UTILS_AUDIT_FILES = [
    'utils/agentActionLog.js',
    'utils/tenantIsolation.js',
    'routes/superadmin/_shared.js',
    'routes/admin/marketingAssetsRoutes.js',
];

// Archivos con violaciones conocidas que esta rama (A19) NO arregla --
// cobros/campañas/citas viven en ramas hermanas (fix/A18-tanda1-claude,
// fix/A18-tanda2-claude, fix/A18-tanda3-claude) todavía no mergeadas acá.
// No es que estén rotos de verdad -- es que esos commits no están en
// esta rama. Ver la nota de "ESTADO POR RAMA" al principio del archivo.
const SKIP_FILES = {
    'routes/stripeWebhook.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'routes/mercadopagoWebhook.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'routes/webhooks-billing.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'routes/superadmin/billingRoutes.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'services/cron-billing.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'services/commissionEngine.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'services/dialerAgentService.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'services/paymentReminderService.js': 'tanda 1 (cobros) -- en fix/A18-tanda1-claude, no mergeada en A19',
    'services/campaignQueueService.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/dialerQueueService.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/dialerConversationRelayService.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/followUp/followUpHelpers.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/followUp/followUpApproval.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/followUp/followUpSalesChecks.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/followUp/followUpSensitiveChecks.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'routes/saas/campaignRoutes.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'routes/saas/dialerRoutes.js': 'tanda 2 (campañas) -- en fix/A18-tanda2-claude, no mergeada en A19',
    'services/appointmentService.js': 'tanda 3 (citas) -- en fix/A18-tanda3-claude, no mergeada en A19',
    'services/reminderService.js': 'tanda 3 (citas) -- en fix/A18-tanda3-claude, no mergeada en A19',
    'services/courseReminderService.js': 'tanda 3 (citas) -- en fix/A18-tanda3-claude, no mergeada en A19',
    'services/noShowService.js': 'tanda 3 (citas) -- en fix/A18-tanda3-claude, no mergeada en A19',
    'services/followUp/followUpAppointmentChecks.js': 'tanda 3 (citas) -- en fix/A18-tanda3-claude, no mergeada en A19',
};

const WRITE_METHOD_RE = /\.(insert|update|upsert|rpc)\(/;
// A19: FROM_RE original (`/\.from\(/`) nunca dio falso positivo en los 4
// buckets de negocio, pero en utils/ (código con mucho `crypto`) sí --
// `Buffer.from(...)` matchea `.from(` igual que `supabase.from(`. Acotado
// a que el identificador del cliente aparezca pegado a `.from(` (con o
// sin `()` de por medio, para cubrir `db().from(`).
const FROM_RE = /\b(supabase|supabaseAdmin|db|client)\b\s*\(?\s*\)?\s*\.\s*from\(/;
const CLIENT_IDENTIFIER_RE = /\b(supabase|supabaseAdmin|db)\b/;
const ERROR_CAPTURE_RE = /\berror\b/; // dentro de un destructure tipo `{ error }`, `{ data, error }`, `{ error: xErr }`
// 18 nov 2026 (rebase de tanda 2 sobre A19): faltaba el estilo
// `.then(({ error }) => {...})` -- destructure como parámetro de arrow
// function, no `const {...} =` / `let {...} =`. Encontrado al rebasear
// tanda 2: 3 falsos positivos reales en dialerConversationRelayService.js
// (x2) y campaignRoutes.js, los tres correctamente arreglados con este
// estilo (doble swallow `.then().catch()` corregido a
// `.then(({error}) => { if (error) ... })`), pero el heurístico viejo no
// los reconocía como "chequeado" y los marcaba como violación igual.
const DESTRUCTURE_RE = /const\s*\{[^}]*\}\s*=|let\s*\{[^}]*\}\s*=|\(\s*\{[^}]*\}\s*\)\s*=>/;

/**
 * Escanea un archivo y devuelve la lista de números de línea (1-indexed)
 * que parecen un .insert/.update/.upsert/.rpc de Supabase SIN un
 * destructure de `error` en las ~12 líneas hacia atrás (incluida la
 * propia línea) NI en las ~8 líneas hacia adelante.
 *
 * 18 nov 2026 (rebase de tanda 2): la ventana hacia adelante hacía falta
 * para el patrón `client.from(x).update({...multilinea...}).eq(...)
 * .then(({error}) => {...})` -- el destructure de `error` vive en el
 * `.then()`, que cierra la llamada varias líneas DESPUÉS de donde
 * `.update(` dispara la detección. Sin mirar hacia adelante, un fix real
 * y correcto con este estilo se marcaba como violación igual.
 */
function findUncheckedWrites(absPath) {
    const text = fs.readFileSync(absPath, 'utf8');
    const lines = text.split('\n');
    const violations = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!WRITE_METHOD_RE.test(line)) continue;

        const isRpc = /\.rpc\(/.test(line);
        const windowStart = Math.max(0, i - 12);
        const windowEnd = Math.min(lines.length - 1, i + 8);
        const backWindow = lines.slice(windowStart, i + 1).join('\n');
        const fullWindow = lines.slice(windowStart, windowEnd + 1).join('\n');

        // ¿Es realmente una llamada a un cliente de Supabase? -- .from(
        // cerca (insert/update/upsert), o un identificador de cliente
        // conocido en la misma línea para .rpc(. Esto SÍ se queda mirando
        // solo hacia atrás -- el `.from(`/identificador siempre precede
        // al método de escritura en una cadena real.
        const looksLikeSupabaseCall = isRpc
            ? CLIENT_IDENTIFIER_RE.test(line) || FROM_RE.test(backWindow)
            : FROM_RE.test(backWindow);
        if (!looksLikeSupabaseCall) continue;

        // ¿Hay un destructure con `error` en la ventana completa (atrás
        // Y adelante)?
        const hasErrorDestructure = fullWindow
            .split('\n')
            .some(l => DESTRUCTURE_RE.test(l) && ERROR_CAPTURE_RE.test(l));

        if (!hasErrorDestructure) {
            violations.push(i + 1); // 1-indexed para que coincida con el editor
        }
    }
    return violations;
}

function scanFiles(relPaths) {
    const results = {};
    for (const rel of relPaths) {
        const abs = path.join(SERVER_ROOT, rel);
        if (!fs.existsSync(abs)) continue; // archivo renombrado/movido -- no es este test el que lo detecta
        results[rel] = findUncheckedWrites(abs);
    }
    return results;
}

// A19: "incluye utils/ en el test guardia" -- a diferencia de los 4
// buckets de negocio (listas explícitas de archivos ya auditados a
// mano), acá se camina el DIRECTORIO completo, para cubrir cualquier
// archivo de utils/ (no solo los 2 que tenían el bug hoy) de forma
// genuinamente hacia adelante.
function walkJsFiles(relDir) {
    const absDir = path.join(SERVER_ROOT, relDir);
    const out = [];
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            out.push(...walkJsFiles(path.join(relDir, entry.name)));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            out.push(path.join(relDir, entry.name).split(path.sep).join('/'));
        }
    }
    return out;
}

test('A19 guardia -- las 2 copias de logAdminAction no tienen ningún .insert/.update/.upsert/.rpc sin chequear error', () => {
    const results = scanFiles(UTILS_AUDIT_FILES.filter(f => f.startsWith('routes/')));
    const withViolations = Object.entries(results).filter(([, lines]) => lines.length > 0);
    assert.deepEqual(
        withViolations,
        [],
        `Encontré escrituras sin chequear error en los logs de auditoría (ya deberían estar arreglados en A19): ${JSON.stringify(withViolations)}`
    );
});

test('A19 guardia -- TODO server/utils/ (directorio completo, no solo una lista) sin ninguna escritura sin chequear error', () => {
    const utilsFiles = walkJsFiles('utils');
    const results = scanFiles(utilsFiles);
    const withViolations = Object.entries(results).filter(([, lines]) => lines.length > 0);
    assert.deepEqual(
        withViolations,
        [],
        `Encontré escrituras sin chequear error en server/utils/: ${JSON.stringify(withViolations)}`
    );
});

test('A18 guardia -- costos (aiCostTracker.js) sigue limpio', () => {
    const results = scanFiles(COSTOS_FILES);
    const withViolations = Object.entries(results).filter(([, lines]) => lines.length > 0);
    assert.deepEqual(withViolations, [], `costos tiene violaciones nuevas: ${JSON.stringify(withViolations)}`);
});

test('A18/A19 guardia -- la skip list no está vieja (cada archivo listado todavía tiene al menos una violación real EN ESTA RAMA)', () => {
    const allSkipFiles = Object.keys(SKIP_FILES);
    const results = scanFiles(allSkipFiles);
    const stale = allSkipFiles.filter(f => (results[f] || []).length === 0);
    assert.deepEqual(
        stale,
        [],
        `Estos archivos de la skip list ya no tienen violaciones en esta rama -- sacalos de SKIP_FILES (o esta rama ya trae el fix de otra tanda): ${JSON.stringify(stale)}`
    );
});

test('A19 guardia -- ningún archivo de utils/ (arreglado en A19) aparece por error en la skip list de otra tanda', () => {
    const leaked = UTILS_AUDIT_FILES.filter(f => SKIP_FILES[f]);
    assert.deepEqual(leaked, [], `Archivo de A19 colado en la skip list de otra tanda: ${JSON.stringify(leaked)}`);
});

// Documenta (sin bloquear) el estado de las otras tandas EN ESTA RAMA --
// útil para ver de un vistazo qué trae esta rama y qué no. En la rama
// A19 estos tres buckets muestran violaciones a propósito (viven en
// ramas hermanas no mergeadas acá) -- no es una alarma, es el inventario.
test('A18/A19 guardia -- reporte informativo de cobros/campañas/citas en esta rama (no bloqueante)', () => {
    const cobros = scanFiles(COBROS_FILES);
    const campanas = scanFiles(CAMPANAS_FILES);
    const citas = scanFiles(CITAS_FILES);
    const totalCobros = Object.values(cobros).reduce((n, v) => n + v.length, 0);
    const totalCampanas = Object.values(campanas).reduce((n, v) => n + v.length, 0);
    const totalCitas = Object.values(citas).reduce((n, v) => n + v.length, 0);
    console.log(`[A18/A19 guardia] Cobros (tanda 1, rama hermana): ${totalCobros} sitios sin chequear EN ESTA RAMA.`);
    console.log(`[A18/A19 guardia] Campañas (tanda 2, rama hermana): ${totalCampanas} sitios sin chequear EN ESTA RAMA.`);
    console.log(`[A18/A19 guardia] Citas (tanda 3, rama hermana): ${totalCitas} sitios sin chequear EN ESTA RAMA.`);
    assert.ok(true);
});
