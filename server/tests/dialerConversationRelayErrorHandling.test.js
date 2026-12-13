/**
 * tests/dialerConversationRelayErrorHandling.test.js — A18, tanda 2 (18
 * nov 2026).
 *
 * dialerConversationRelayService.js tenía 2 sitios con un doble swallow:
 * `.then(() => {})` descartaba {data,error} sin siquiera destructurar, y
 * el `.catch(() => {})` encadenado atrás NO lo cubre (el cliente de
 * Supabase resuelve {error}, no rechaza la promesa).
 *
 * 1. Marcar 'answered' al llegar el frame 'setup' (fire-and-forget,
 *    nunca bloqueó la conexión -- se mantiene así, solo se agrega el
 *    chequeo de error).
 * 2. Marcar 'completed' + transcript al cerrar el socket -- el más
 *    importante: si fallaba en silencio, la fila quedaba 'answered' para
 *    siempre SIN transcript, y dialerPromptRefinementService.js (que
 *    depende de ese transcript) nunca tenía nada real que analizar.
 *
 * Se invoca el handler de 'connection' directo via wss.emit() -- attachDialerRelayServer()
 * usa WebSocketServer({noServer:true}) y no hace el handshake real acá
 * (lo hace el caller, index.js), así que no hace falta un servidor HTTP
 * real ni un cliente WS real para ejercitar la lógica.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockBarePackage(name, exportsObj) {
    const full = require.resolve(name);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

// La `ws` real (WebSocketServer) hace crashear el reporter de `node --test`
// con "Unable to deserialize cloned data" en este entorno (Node 24) --
// nada que ver con la lógica bajo prueba, que solo necesita un
// EventEmitter con .on('connection', cb). Se mockea, mismo criterio que
// 'bull' en otros tests de este proyecto.
class FakeWebSocketServer extends EventEmitter {
    constructor() { super(); }
}
mockBarePackage('ws', { WebSocketServer: FakeWebSocketServer });

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

class FakeSocket extends EventEmitter {
    constructor() { super(); this.sent = []; this.closed = null; }
    send(data) { this.sent.push(data); }
    close(code, reason) { this.closed = { code, reason }; }
}

// Captura los TRES canales, no solo error. El servicio loguea emojis
// (📞, 🚫, ↪️) por console.log, y la salida multibyte del hijo rompe el IPC del
// runner de Node 20 ("Unable to deserialize cloned data",
// internal/test_runner/runner). Silenciar la salida del test evita ese camino.
// Mismo nombre para no tocar los llamadores.
function captureConsoleError() {
    // `calls` sigue siendo SOLO console.error: las aserciones existentes
    // cuentan errores, no logs. La salida de log/warn se descarta, que es lo
    // que rompe el IPC del runner en Node 20.
    const calls = [];
    const original = { log: console.log, warn: console.warn, error: console.error };
    console.log = () => {};
    console.warn = () => {};
    console.error = (...args) => calls.push(args);
    return {
        calls,
        restore: () => {
            console.log = original.log;
            console.warn = original.warn;
            console.error = original.error;
        },
    };
}

function setup({ answeredUpdateError = null, completedUpdateError = null } = {}) {
    const updateCalls = [];
    const client = {
        from(table) {
            return {
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => ({ data: { id: 'call-1', tenant_id: null, script_type: null, lead_id: null, collections_account_id: null }, error: null })
                    })
                }),
                update: (patch) => ({
                    eq: () => {
                        updateCalls.push(patch);
                        const err = patch.status === 'answered' ? answeredUpdateError : (patch.status === 'completed' ? completedUpdateError : null);
                        return Promise.resolve({ data: err ? null : {}, error: err });
                    }
                })
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/dialerAgentService.js', { runDialerAgentLoop: async () => ({ text: 'ok', transferRequested: false }) });
    mockModule('services/voiceAccessibilityIntent.js', { detectVoiceAccessibilitySignal: () => false, ACCESSIBILITY_INSTRUCTION: '' });
    mockModule('services/telnyxProvisioningCore.js', { TELNYX_API_BASE: 'https://api.telnyx.com', authHeaders: () => ({}) });
    mockModule('services/telnyxRelayToken.js', { verifyRelayToken: () => null });

    const { attachDialerRelayServer } = freshRequire('services/dialerConversationRelayService.js');
    const wss = attachDialerRelayServer({ on: () => {} }); // httpServer fake -- no se usa el upgrade real acá
    return { wss, updateCalls };
}

function connect(wss, url = '/dialer-relay') {
    const socket = new FakeSocket();
    wss.emit('connection', socket, { url });
    return socket;
}

test("setup -- marca 'answered'; si falla, se loguea con detalle real (antes desaparecía con .then(()=>{}))", async () => {
    const { wss } = setup({ answeredUpdateError: PG_ERROR });
    const socket = connect(wss);

    const cap = captureConsoleError();
    socket.emit('message', JSON.stringify({ type: 'setup', callControlId: 'cc-1', callSid: 'sid-1', from: '+5491100000000', to: '+5491100000001' }));
    // El update es fire-and-forget (.then), no se espera con await en el
    // código real -- se le da una vuelta del microtask queue.
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, "el fallo al marcar 'answered' debía loguearse con detalle real");
});

test("setup -- marca 'answered' sin error -- no loguea nada (camino feliz intacto)", async () => {
    const { wss } = setup({ answeredUpdateError: null });
    const socket = connect(wss);

    const cap = captureConsoleError();
    socket.emit('message', JSON.stringify({ type: 'setup', callControlId: 'cc-2', callSid: 'sid-2', from: '+5491100000002', to: '+5491100000003' }));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    cap.restore();

    assert.equal(cap.calls.length, 0);
});

test("close -- marca 'completed' con transcript; si falla, se loguea con detalle real (antes doble swallow: then(()=>{}).catch(()=>{}))", async () => {
    const { wss } = setup({ completedUpdateError: PG_ERROR });
    const socket = connect(wss);

    // setup primero, para que callLogId quede resuelto antes del close.
    socket.emit('message', JSON.stringify({ type: 'setup', callControlId: 'cc-3', callSid: 'sid-3', from: '+5491100000004', to: '+5491100000005' }));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const cap = captureConsoleError();
    await Promise.resolve(socket.emit('close'));
    // socket.on('close', async () => {...}) -- el handler es async, dejar
    // correr microtasks para que llegue al update.
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, "el fallo al marcar 'completed' debía loguearse con detalle real -- antes se perdía el transcript en silencio total");
});

test("close -- marca 'completed' sin error -- no loguea nada (camino feliz intacto)", async () => {
    const { wss, updateCalls } = setup({ completedUpdateError: null });
    const socket = connect(wss);

    socket.emit('message', JSON.stringify({ type: 'setup', callControlId: 'cc-4', callSid: 'sid-4', from: '+5491100000006', to: '+5491100000007' }));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const cap = captureConsoleError();
    await Promise.resolve(socket.emit('close'));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    cap.restore();

    assert.equal(cap.calls.length, 0);
    assert.ok(updateCalls.some(p => p.status === 'completed'), 'debe haber intentado marcar completed');
});
