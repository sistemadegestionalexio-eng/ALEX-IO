// writeQueue.js -- Fase 2 del watchdog de Supabase (10 dic 2026), pieza de
// soporte para dbFailoverClient.js.
//
// Cuando Supabase está caído, un INSERT no se puede escribir en ningún
// lado en el momento (escribirlo en el espejo de Neon se perdería en la
// próxima sincronización -- la replicación es de un solo sentido). Esta
// cola lo guarda en un archivo local (append-only, JSON por línea) y lo
// reproduce contra Supabase cuando el watchdog detecta que volvió.
//
// Deliberadamente simple: un archivo, no una tabla ni una cola externa --
// el volumen esperado es bajo (dura mientras Supabase está caído, no
// más) y no vale la pena otra pieza de infra que también pueda fallar.
// No sobrevive un `rm`/redeploy del filesystem efímero de Render -- eso
// es un límite conocido y aceptado, no un bug: el objetivo es cubrir un
// corte de minutos/horas, no un desastre que borre el disco.
const fs = require('fs');
const path = require('path');

const QUEUE_PATH = process.env.DB_FAILOVER_QUEUE_PATH || path.join(__dirname, '..', 'data', 'db-failover-queue.jsonl');

function ensureDir() {
    const dir = path.dirname(QUEUE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/** Encola un INSERT pendiente. entry: { table, row } */
function enqueue(entry) {
    ensureDir();
    fs.appendFileSync(QUEUE_PATH, `${JSON.stringify(entry)}\n`);
}

function readAll() {
    if (!fs.existsSync(QUEUE_PATH)) return [];
    return fs.readFileSync(QUEUE_PATH, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
}

function size() {
    return readAll().length;
}

/**
 * Reproduce la cola en orden contra `replayFn(entry) -> Promise<{error}>`.
 * Se detiene en el primer fallo (para no perder el orden ni reproducir
 * dos veces lo que ya se escribió) y deja en el archivo solo lo que no se
 * pudo reproducir todavía.
 * @returns {Promise<{replayed: number, remaining: number, failed: boolean}>}
 */
async function drain(replayFn) {
    const entries = readAll();
    let replayed = 0;
    for (const entry of entries) {
        try {
            const { error } = await replayFn(entry);
            if (error) break;
            replayed += 1;
        } catch (err) {
            break;
        }
    }
    const remaining = entries.slice(replayed);
    ensureDir();
    if (remaining.length > 0) {
        fs.writeFileSync(QUEUE_PATH, remaining.map((e) => JSON.stringify(e)).join('\n') + '\n');
    } else if (fs.existsSync(QUEUE_PATH)) {
        fs.writeFileSync(QUEUE_PATH, '');
    }
    return { replayed, remaining: remaining.length, failed: remaining.length > 0 };
}

module.exports = { enqueue, drain, size, QUEUE_PATH };
