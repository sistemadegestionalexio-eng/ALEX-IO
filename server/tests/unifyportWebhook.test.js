/**
 * unifyportWebhook.test.js — unifyportWebhook.js (UnifyPort / TikTok).
 *
 * Mismo estándar que MT1 (tests/mt1-webhook-signatures.test.js):
 *
 *   A) RECHAZAN (401/400/503): sin firma, firma inventada, firma de OTRA clave,
 *      firma con timestamp viejo, firma mal formada, secreto no configurado.
 *   B) 200 PERO NO PROCESAN: evento que no es message.received, mensaje
 *      saliente, cuenta desconocida, duplicado.
 *   C) 200 Y SÍ PROCESAN: mensaje entrante válido, con el instanceId correcto.
 *
 * La prueba de que los tests sirven es la mutación: si se cambia el secreto o se
 * saltea la verificación, cae el caso correspondiente.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('node:path');

const SECRETO = 'secreto-de-prueba-unifyport-0123456789';
const OTRO_SECRETO = 'secreto-de-OTRO-workspace-9876543210';

// Espía del router: se reemplaza antes de requerir el webhook.
const procesados = [];
const RUTA_ROUTER = require.resolve('../services/messageRouter.js');
require.cache[RUTA_ROUTER] = {
    id: RUTA_ROUTER,
    filename: RUTA_ROUTER,
    loaded: true,
    exports: {
        createStandardizedMessage: (platform, senderId, text, metadata = {}) => ({
            platform, senderId, text, metadata, timestamp: new Date().toISOString(),
        }),
        handleIncomingMessage: async (msg) => { procesados.push(msg); },
    },
};

const RUTA_WEBHOOK = require.resolve('../routes/unifyportWebhook.js');
delete require.cache[RUTA_WEBHOOK];
const webhook = require(RUTA_WEBHOOK);

const { verificarFirmaWebhook } = require('../services/unifyportAPI');

// ── helpers ───────────────────────────────────────────────────────────────

function firmar(cuerpo, { secreto = SECRETO, timestamp = Math.floor(Date.now() / 1000) } = {}) {
    const raw = Buffer.from(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo));
    const firma = crypto.createHmac('sha256', secreto).update(`${timestamp}.`).update(raw).digest('hex');
    return { raw, firma, timestamp };
}

function evento({ id = 'evt_1', tipo = 'message.received', direccion = 'inbound', accountId = 'acc_1', texto = 'hola' } = {}) {
    return {
        id,
        type: tipo,
        provider: 'tiktok',
        account_id: accountId,
        occurred_at: new Date().toISOString(),
        data: {
            conversation: { id: 'conv_1', type: 'user' },
            sender: { id: 'user_778', type: 'user', name: 'Jordan' },
            message: { id: 'msg_1', text: texto, direction: direccion, sent_at: new Date().toISOString() },
        },
    };
}

/** Ejecuta el router con un request simulado y devuelve {codigo, cuerpo}. */
async function llamar({ cuerpo, firma, timestamp, sinSecreto = false, limpiar = true }) {
    const req = {
        method: 'POST',
        url: '/',
        originalUrl: '/api/webhooks/unifyport',
        baseUrl: '',
        rawBody: Buffer.from(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
        body: cuerpo,
        headers: {
            'x-device-signature': firma,
            'x-device-timestamp': timestamp === undefined ? undefined : String(timestamp),
        },
        get(nombre) {
            return this.headers[String(nombre).toLowerCase()];
        },
    };
    let codigo = null;
    let respuesta = null;
    let resolver;
    const listo = new Promise((r) => { resolver = r; });
    const res = {
        status(c) { codigo = c; return res; },
        json(b) { respuesta = b; resolver(); return res; },
    };

    if (sinSecreto) delete process.env.UNIFYPORT_SIGNING_SECRET;
    else process.env.UNIFYPORT_SIGNING_SECRET = SECRETO;
    process.env.UNIFYPORT_WEBHOOK_SYNC = '1';
    process.env.UNIFYPORT_INSTANCE_MAP = JSON.stringify({ acc_1: 'inst_1' });
    if (limpiar) webhook.VISTOS.clear();

    webhook(req, res, () => resolver());
    await Promise.race([listo, new Promise((r) => setTimeout(r, 2000))]);
    return { codigo, respuesta };
}

// ── A) rechazan ───────────────────────────────────────────────────────────

test('A1 · sin firma ni timestamp -> 401, no procesa', async () => {
    procesados.length = 0;
    const r = await llamar({ cuerpo: evento(), firma: undefined, timestamp: undefined });
    assert.equal(r.codigo, 401);
    assert.equal(procesados.length, 0);
});

test('A2 · firma inventada -> 401, no procesa', async () => {
    procesados.length = 0;
    const r = await llamar({ cuerpo: evento(), firma: 'a'.repeat(64), timestamp: Math.floor(Date.now() / 1000) });
    assert.equal(r.codigo, 401);
    assert.equal(procesados.length, 0);
});

test('A3 · firma con OTRA clave (firma ajena) -> 401, no procesa', async () => {
    procesados.length = 0;
    const { firma, timestamp } = firmar(evento(), { secreto: OTRO_SECRETO });
    const r = await llamar({ cuerpo: evento(), firma, timestamp });
    assert.equal(r.codigo, 401, 'una firma válida de otro workspace no puede pasar');
    assert.equal(procesados.length, 0);
});

test('A4 · timestamp viejo (replay) -> 401, no procesa', async () => {
    procesados.length = 0;
    const viejo = Math.floor(Date.now() / 1000) - 3600;
    const { firma } = firmar(evento(), { timestamp: viejo });
    const r = await llamar({ cuerpo: evento(), firma, timestamp: viejo });
    assert.equal(r.codigo, 401);
    assert.equal(procesados.length, 0);
});

test('A5 · firma mal formada -> 401', async () => {
    procesados.length = 0;
    const r = await llamar({ cuerpo: evento(), firma: 'no-es-hex', timestamp: Math.floor(Date.now() / 1000) });
    assert.equal(r.codigo, 401);
    assert.equal(procesados.length, 0);
});

test('A6 · sin secreto configurado -> 503, no procesa nada', async () => {
    procesados.length = 0;
    const { firma, timestamp } = firmar(evento());
    const r = await llamar({ cuerpo: evento(), firma, timestamp, sinSecreto: true });
    assert.equal(r.codigo, 503);
    assert.equal(procesados.length, 0);
});

// ── B) 200 pero no procesan ───────────────────────────────────────────────

test('B1 · evento que no es message.received -> 200, no procesa', async () => {
    procesados.length = 0;
    const cuerpo = evento({ tipo: 'account.updated' });
    const { firma, timestamp } = firmar(cuerpo);
    const r = await llamar({ cuerpo, firma, timestamp });
    assert.equal(r.codigo, 200);
    assert.equal(procesados.length, 0);
});

test('B2 · mensaje saliente -> 200, no procesa', async () => {
    procesados.length = 0;
    const cuerpo = evento({ direccion: 'outbound' });
    const { firma, timestamp } = firmar(cuerpo);
    const r = await llamar({ cuerpo, firma, timestamp });
    assert.equal(r.codigo, 200);
    assert.equal(procesados.length, 0);
});

test('B3 · account_id desconocido -> 200, no procesa', async () => {
    procesados.length = 0;
    const cuerpo = evento({ accountId: 'acc_desconocida' });
    const { firma, timestamp } = firmar(cuerpo);
    const r = await llamar({ cuerpo, firma, timestamp });
    assert.equal(r.codigo, 200);
    assert.equal(r.respuesta.unknown_account, true);
    assert.equal(procesados.length, 0);
});

test('B4 · evento duplicado -> 200 y procesa UNA sola vez', async () => {
    procesados.length = 0;
    const cuerpo = evento({ id: 'evt_dup' });
    const { firma, timestamp } = firmar(cuerpo);

    await llamar({ cuerpo, firma, timestamp });
    assert.equal(procesados.length, 1);

    // Se vuelve a mandar igual: la firma sigue válida, pero el id ya se vio.
    webhook.VISTOS.set('evt_dup', Date.now());
    const r = await llamar({ cuerpo, firma, timestamp, limpiar: false });
    assert.equal(r.codigo, 200);
    assert.equal(procesados.length, 1, 'el duplicado no puede procesarse dos veces');
});

// ── C) 200 y procesan ─────────────────────────────────────────────────────

test('C1 · mensaje entrante válido -> procesa con el instanceId resuelto', async () => {
    procesados.length = 0;
    const cuerpo = evento({ texto: '¿tienen stock?' });
    const { firma, timestamp } = firmar(cuerpo);
    const r = await llamar({ cuerpo, firma, timestamp });
    assert.equal(r.codigo, 200);
    assert.equal(procesados.length, 1);
    const msg = procesados[0];
    assert.equal(msg.platform, 'unifyport');
    assert.equal(msg.senderId, 'user_778');
    assert.equal(msg.text, '¿tienen stock?');
    assert.equal(msg.metadata.instanceId, 'inst_1');
    assert.equal(msg.metadata.provider, 'tiktok');
    assert.equal(msg.metadata.accountId, 'acc_1');
});

// ── el verificador, aislado ───────────────────────────────────────────────

test('verificador: firma válida, clave ajena y ventana', () => {
    const cuerpo = { hola: 'mundo' };
    const { raw, firma, timestamp } = firmar(cuerpo);

    assert.equal(verificarFirmaWebhook({ rawBody: raw, timestamp, signature: firma, secret: SECRETO }).ok, true);
    assert.equal(verificarFirmaWebhook({ rawBody: raw, timestamp, signature: firma, secret: OTRO_SECRETO }).ok, false);

    const ahora = Date.now();
    assert.equal(
        verificarFirmaWebhook({ rawBody: raw, timestamp, signature: firma, secret: SECRETO, ahora: ahora + 60 * 60 * 1000 }).ok,
        false,
        'un timestamp viejo no puede pasar',
    );
});

// ── D) eventos de cuenta: la sesión caída no puede pasar en silencio ──────

function espiarRepo() {
    const llamadas = [];
    const original = webhook.repo.actualizarEstado;
    webhook.repo.actualizarEstado = async (accountId, campos) => { llamadas.push({ accountId, campos }); return true; };
    return { llamadas, restaurar: () => { webhook.repo.actualizarEstado = original; } };
}

test('D1 · account.auth.failed -> 200, marca re-autorización y NO procesa mensaje', async () => {
    procesados.length = 0;
    const espia = espiarRepo();
    try {
        const cuerpo = evento({ id: 'evt_auth_fail', tipo: 'account.auth.failed' });
        const { firma, timestamp } = firmar(cuerpo);
        const r = await llamar({ cuerpo, firma, timestamp });
        assert.equal(r.codigo, 200);
        assert.equal(r.respuesta.requiere_reauth, true);
        assert.equal(espia.llamadas.length, 1);
        assert.equal(espia.llamadas[0].campos.requiere_reauth, true);
        assert.equal(espia.llamadas[0].campos.status, 'auth_failed');
        assert.equal(procesados.length, 0, 'un evento de cuenta no es un mensaje');
    } finally { espia.restaurar(); }
});

test('D2 · account.status.updated -> 200 y guarda status/runtime_status', async () => {
    procesados.length = 0;
    const espia = espiarRepo();
    try {
        const cuerpo = {
            id: 'evt_status', type: 'account.status.updated', provider: 'tiktok', account_id: 'acc_1',
            data: { account: { status: 'active', runtime_status: 'running' } },
        };
        const { firma, timestamp } = firmar(cuerpo);
        const r = await llamar({ cuerpo, firma, timestamp });
        assert.equal(r.codigo, 200);
        assert.equal(espia.llamadas.length, 1);
        assert.equal(espia.llamadas[0].campos.status, 'active');
        assert.equal(espia.llamadas[0].campos.runtime_status, 'running');
        assert.equal(procesados.length, 0);
    } finally { espia.restaurar(); }
});

test('D3 · account.auth.failed con FIRMA AJENA -> 401 y no toca la cuenta', async () => {
    procesados.length = 0;
    const espia = espiarRepo();
    try {
        const cuerpo = evento({ id: 'evt_auth_fail_2', tipo: 'account.auth.failed' });
        const { firma, timestamp } = firmar(cuerpo, { secreto: OTRO_SECRETO });
        const r = await llamar({ cuerpo, firma, timestamp });
        assert.equal(r.codigo, 401);
        assert.equal(espia.llamadas.length, 0, 'sin firma válida no se escribe estado');
    } finally { espia.restaurar(); }
});

test('D4 · account.auth.failed sin secreto configurado -> 503 y no toca la cuenta', async () => {
    procesados.length = 0;
    const espia = espiarRepo();
    try {
        const cuerpo = evento({ id: 'evt_auth_fail_3', tipo: 'account.auth.failed' });
        const { firma, timestamp } = firmar(cuerpo);
        const r = await llamar({ cuerpo, firma, timestamp, sinSecreto: true });
        assert.equal(r.codigo, 503);
        assert.equal(espia.llamadas.length, 0);
    } finally { espia.restaurar(); }
});
