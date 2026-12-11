// dbFailoverClient.js -- Fase 2 del watchdog de Supabase (10 dic 2026,
// incidente de Disk IO Budget agotado). Ver docs/NEON.md para el porqué
// de las restricciones de abajo -- ALEX IO habla la API REST de
// Supabase, no Postgres directo, así que un espejo de datos en Neon NO
// alcanza para "levantar" la plataforma completa (auth, RLS, storage).
//
// Alcance deliberadamente acotado al camino crítico real (el bot de
// WhatsApp respondiendo a clientes -- NO el login del panel, que no
// pasa por acá):
//
//  - SOLO .from(table).select(...) se redirige a un espejo de Neon
//    (vía PostgREST self-hosted apuntando a Neon, con el mismo JWT
//    secret que Supabase -- mismo protocolo que supabase-js ya habla,
//    así los call sites existentes no cambian). Si NEON_POSTGREST_URL
//    no está configurado, el failover de lectura no hace nada --
//    mismo comportamiento que hoy (falla si Supabase está caído).
//  - SOLO .insert() se encola localmente (writeQueue.js) y se reproduce
//    contra Supabase cuando el watchdog detecta que volvió. .update/
//    .upsert/.delete NO se interceptan -- reproducir un UPDATE/DELETE
//    de forma fiel requeriría rastrear los filtros .eq()/.match()
//    acumulados, que supabase-js no expone en su API pública. Quedan
//    para una iteración futura si hace falta; mientras tanto se
//    comportan como siempre (fallan si Supabase está realmente caído,
//    no es una regresión).
//  - .rpc(), .auth, .storage NO tienen equivalente en el espejo --
//    siguen yendo a Supabase tal cual, con o sin failover activo.
//
// Por qué no se escribe directo en el espejo de Neon: la replicación es
// de un solo sentido (Supabase -> Neon). Escribir ahí se perdería en la
// próxima sincronización -- split-brain, el riesgo que ya se había
// señalado al diseñar la Fase 1.
const { createClient } = require('@supabase/supabase-js');
const writeQueue = require('./writeQueue');

let failoverActive = false;
let mirrorClient = null;

function getMirrorClient() {
    if (mirrorClient) return mirrorClient;
    const url = process.env.NEON_POSTGREST_URL;
    const key = process.env.NEON_POSTGREST_KEY;
    if (!url || !key) return null;
    mirrorClient = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    return mirrorClient;
}

function isFailoverActive() {
    return failoverActive;
}

function activateFailover() {
    if (failoverActive) return;
    failoverActive = true;
    console.error('[DbFailover] 🔴 Activado -- lecturas (.select) a Neon si está configurado, INSERTs encolados localmente.');
}

/**
 * Reproduce la cola de INSERTs pendientes contra el cliente real de
 * Supabase. Si se vació por completo, desactiva el failover -- si algo
 * sigue sin poder escribirse, se mantiene activo (todavía no es seguro
 * volver a leer/escribir directo).
 */
async function deactivateFailover(realClient) {
    if (!failoverActive) return { replayed: 0, remaining: 0, failed: false };
    const result = await writeQueue.drain(({ table, row }) => realClient.from(table).insert(row));
    if (!result.failed) {
        failoverActive = false;
        console.log(`[DbFailover] 🟢 Desactivado -- se reprodujeron ${result.replayed} INSERT(s) pendientes contra Supabase.`);
    } else {
        console.warn(`[DbFailover] Todavía quedan ${result.remaining} INSERT(s) sin reproducir -- failover se mantiene activo.`);
    }
    return result;
}

/** Stub mínimo, "thenable" y encadenable, para no romper call sites que
 * hacen .insert(row).select()/.single() esperando la fila insertada --
 * durante el failover no sabemos esa fila todavía (recién se escribe
 * cuando se reproduce la cola), así que resuelve siempre con data: null. */
function makeQueuedInsertResult() {
    const result = { data: null, error: null };
    const stub = {
        select: () => stub,
        single: () => stub,
        maybeSingle: () => stub,
        eq: () => stub,
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
        catch: (fn) => Promise.resolve(result).catch(fn),
    };
    return stub;
}

function wrapTable(realClient, table) {
    return {
        select: (...args) => {
            const mirror = isFailoverActive() ? getMirrorClient() : null;
            if (mirror) return mirror.from(table).select(...args);
            return realClient.from(table).select(...args);
        },
        insert: (row) => {
            if (isFailoverActive()) {
                writeQueue.enqueue({ table, row });
                return makeQueuedInsertResult();
            }
            return realClient.from(table).insert(row);
        },
        update: (...args) => realClient.from(table).update(...args),
        upsert: (...args) => realClient.from(table).upsert(...args),
        delete: (...args) => realClient.from(table).delete(...args),
    };
}

/** Envuelve un cliente real de supabase-js en un Proxy transparente que
 * solo intercepta .from(table) (ver wrapTable). Todo lo demás (.rpc,
 * .auth, .storage) se devuelve atado a `target` -- nunca a este Proxy --
 * para no romper si el SDK usa campos privados (#x) internamente, que un
 * Proxy no puede reenviar si `this` termina siendo el Proxy en vez del
 * objeto real. */
function createFailoverClient(realClient) {
    return new Proxy(realClient, {
        get(target, prop, _receiver) {
            if (prop === 'from') return (table) => wrapTable(target, table);
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

module.exports = {
    createFailoverClient,
    activateFailover,
    deactivateFailover,
    isFailoverActive,
    getMirrorClient,
    __resetForTests: () => { failoverActive = false; mirrorClient = null; },
};
