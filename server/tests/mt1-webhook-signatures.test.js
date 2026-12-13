/**
 * MT1 - Todos los webhooks entrantes exigen la firma del proveedor.
 *
 * Inventario medido en produccion (12 dic 2026): 29 endpoints. Ninguno procesa
 * un payload sin verificar, pero no todos lo demuestran igual:
 *
 *   A) RECHAZAN: responden 400/401/403/503 y cortan.
 *   B) ACK SIN PROCESAR: responden 200 a proposito (Meta, TikTok, 360dialog,
 *      ManyChat, Resend y los de pago lo exigen para no reintentar en bucle)
 *      pero NO llegan a procesar. El 200 solo no prueba nada: si alguien borra
 *      la verificacion, el status sigue siendo 200. Por eso a esta familia se
 *      la prueba con una ESPIA sobre el procesamiento.
 *
 * Y una ALARMA: si aparece un archivo de rutas de webhook que no esta en el
 * registro, el test falla solo. Nadie tiene que acordarse de agregarlo.
 */
// Los guards leen process.env al cargar el modulo: se fija ANTES de requerir.
// Se restaura al final (after) para no contaminar otros archivos de test si el
// runner los corre en el mismo proceso (Node 20 en CI lo hace).
const NODE_ENV_ORIGINAL = process.env.NODE_ENV;
const ENCRYPTION_KEY_ORIGINAL = process.env.ENCRYPTION_KEY;
process.env.NODE_ENV = 'production';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

// ── mocks: tienen que quedar puestos antes de requerir los routers ──────────

function mockModule(rel, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', rel));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// express-rate-limit deja un timer por instancia y cuelga el proceso.
mockPackage('express-rate-limit', () => (_req, _res, next) => next());

// Espia del procesamiento: cualquier cosa que un webhook haga "de verdad"
// pasa por aca.
const procesados = [];
const messageRouterMock = new Proxy({
    handleIncomingMessage: async (std) => { procesados.push(std); },
    processIncomingMessage: async (std) => { procesados.push(std); },
    createStandardizedMessage: (platform, from, content, meta) => ({ platform, from, content, meta }),
}, {
    get: (target, prop) => (prop in target ? target[prop] : () => undefined),
});
mockModule('services/messageRouter.js', messageRouterMock);

// Sin instancia configurada: el guard tiene que decidir antes de llegar aca.
mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });

// Supabase: cadena vacia. En produccion el real hace process.exit sin URL.
const cadena = new Proxy(function () {}, {
    get: (_t, prop) => {
        if (prop === 'then') return (res) => res({ data: null, error: null });
        if (prop === 'single' || prop === 'maybeSingle') return async () => ({ data: null, error: null });
        return cadena;
    },
    apply: () => cadena,
});
mockModule('services/supabaseClient.js', {
    supabase: { from: () => cadena, rpc: () => cadena, auth: { getUser: async () => ({ data: { user: null }, error: null }) } },
    isSupabaseEnabled: false,
    getSupabase: () => ({ from: () => cadena, rpc: () => cadena }),
});

// webhooks-billing.js crea su PROPIO cliente con createClient(): sin esto el
// require tira 'supabaseUrl is required' y el test fallaria por el motivo
// equivocado.
mockPackage('@supabase/supabase-js', {
    createClient: () => ({ from: () => cadena, rpc: () => cadena }),
});

const crypto = require('node:crypto');

// Par ed25519 de prueba: la clave PUBLICA se configura en el webhook y la firma
// se hace con OTRA clave privada. Es el caso real de "firma de otro secreto".
function clavePublicaRaw() {
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const der = publicKey.export({ type: 'spki', format: 'der' });
    return der.subarray(der.length - 32); // los ultimos 32 bytes son la clave
}
const PUB_PRUEBA = clavePublicaRaw();
const { privateKey: PRIV_AJENA } = crypto.generateKeyPairSync('ed25519');
function firmaAjena(mensaje) {
    return crypto.sign(null, Buffer.from(String(mensaje), 'utf8'), PRIV_AJENA);
}

function freshRequire(rel) {
    const full = require.resolve(path.join(__dirname, '..', rel));
    delete require.cache[full];
    return require(full);
}

async function pegar(router, mount, method, ruta, { headers = {}, body } = {}) {
    const app = express();
    app.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
    app.use(express.urlencoded({ extended: true, verify: (req, _res, buf) => { if (!req.rawBody) req.rawBody = buf; } }));
    app.use(mount, router);

    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${mount}${ruta}`, {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            body: method === 'POST' ? (body === undefined ? '{}' : body) : undefined,
        });
        const texto = await res.text();
        return { status: res.status, texto };
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

/**
 * El registro. `familia`:
 *   'rechaza' -> sin firma responde uno de `espera` y corta.
 *   'ack'     -> sin firma responde 200 pero NO procesa (se exige la espia).
 */
const CASOS = [
    // ── A · rechazan ─────────────────────────────────────────────────────
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/messenger', familia: 'rechaza', espera: [403] },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/instagram', familia: 'rechaza', espera: [403] },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/discord', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/ycloudWebhook.js', mount: '/api/webhooks/ycloud', method: 'POST', ruta: '/', familia: 'rechaza', espera: [403] },
    // UnifyPort (TikTok por QR): HMAC-SHA256 sobre `timestamp + "." + rawBody`.
    // Sin secreto configurado responde 503 (fail-closed); con secreto y sin
    // firma, 401.
    { archivo: 'routes/unifyportWebhook.js', mount: '/api/webhooks/unifyport', method: 'POST', ruta: '/', familia: 'rechaza', espera: [401, 503] },
    { archivo: 'routes/zernioWebhook.js', mount: '/api/webhooks/zernio', method: 'POST', ruta: '/', familia: 'rechaza', espera: [403] },
    { archivo: 'routes/stripeWebhook.js', mount: '/api/webhooks/stripe', method: 'POST', ruta: '/', familia: 'rechaza', espera: [400] },
    { archivo: 'routes/kakaoWebhook.js', mount: '/api/kakao/webhook', method: 'POST', ruta: '/', familia: 'rechaza', espera: [403] },
    { archivo: 'routes/telnyxWebhook.js', mount: '/api/telnyx/webhook', method: 'POST', ruta: '/', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/telnyxCallWebhook.js', mount: '/api/telnyx/call-webhook', method: 'POST', ruta: '/', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/telnyxVoiceRelay.js', mount: '/api/telnyx/voice-relay', method: 'POST', ruta: '/incoming', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/telnyxDialerRelay.js', mount: '/api/telnyx/dialer', method: 'POST', ruta: '/answered', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/telnyxMetaVerifyRelay.js', mount: '/api/telnyx/meta-verify', method: 'POST', ruta: '/incoming', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/discordWebhook.js', mount: '/api/discord/webhook', method: 'POST', ruta: '/', familia: 'rechaza', espera: [401, 403] },
    { archivo: 'routes/manychat-bridge.js', mount: '/api/manychat', method: 'POST', ruta: '/respond', familia: 'rechaza', espera: [401, 403] },
    // Callback real de Meta (desautorizacion): verifica signed_request HMAC.
    { archivo: 'routes/metaAuthRoutes.js', mount: '/api/meta/auth', method: 'POST', ruta: '/deauthorize',
      familia: 'rechaza', espera: [400, 503], body: '{"signed_request":"Zm9v.YmFy"}' },
    { archivo: 'routes/webhooks-billing.js', mount: '/api/payments', method: 'POST', ruta: '/astropay/webhook', familia: 'rechaza', espera: [401, 403, 503] },
    { archivo: 'routes/webhooks-billing.js', mount: '/api/payments', method: 'POST', ruta: '/paypal/webhook', familia: 'rechaza', espera: [401, 403, 503] },
    { archivo: 'routes/webhooks-billing.js', mount: '/api/payments', method: 'POST', ruta: '/binance/webhook', familia: 'rechaza', espera: [401, 403, 503] },

    // ── B · ACK 200 sin procesar (el 200 es requisito del proveedor) ─────
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/meta', familia: 'ack' },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/tiktok', familia: 'ack' },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/360dialog', familia: 'ack' },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', method: 'POST', ruta: '/manychat', familia: 'ack' },
    { archivo: 'routes/webhooks-email.js', mount: '/api/webhooks', method: 'POST', ruta: '/email', familia: 'ack' },
    { archivo: 'routes/telegramWebhook.js', mount: '/api/telegram/webhook', method: 'POST', ruta: '/', familia: 'ack' },
    { archivo: 'routes/lineWebhook.js', mount: '/api/line/webhook', method: 'POST', ruta: '/', familia: 'ack' },
    { archivo: 'routes/qqWebhook.js', mount: '/api/qq/webhook', method: 'POST', ruta: '/', familia: 'ack' },
    { archivo: 'routes/mercadopagoWebhook.js', mount: '/api/webhooks/mercadopago', method: 'POST', ruta: '/', familia: 'ack' },

];

for (const caso of CASOS) {
    const nombre = `${caso.archivo} ${caso.method} ${caso.mount}${caso.ruta}`;
    test(`${nombre} -- sin firma no procesa`, async () => {
        const router = freshRequire(caso.archivo);
        const antes = procesados.length;
        const r = await pegar(router, caso.mount, caso.method, caso.ruta, { body: caso.body });

        if (caso.familia === 'rechaza') {
            assert.ok(
                caso.espera.includes(r.status),
                `sin firma tiene que rechazar (${caso.espera.join('/')}), recibio ${r.status}: ${r.texto.slice(0, 90)}`,
            );
            assert.equal(procesados.length, antes, 'si rechaza, no puede haber procesado nada');
            return;
        }

        assert.equal(
            procesados.length, antes,
            `sin firma NO puede procesar (respondio ${r.status}), y proceso ${procesados.length - antes} mensaje(s)`,
        );
    });
}


// ── Escenario 2: el secreto ESTA configurado y la firma es falsa ────────────
// El escenario de arriba (sin secreto) solo prueba que rechaza por
// configuracion. Esto prueba que VERIFICA: con el secreto puesto y una firma
// inventada, tiene que rechazar igual. Sin este bloque, borrar la verificacion
// de un webhook deja el test en verde.
const TS = String(Math.floor(Date.now() / 1000));

const CON_SECRETO = [
    { archivo: 'routes/ycloudWebhook.js', mount: '/api/webhooks/ycloud', ruta: '/',
      env: { YCLOUD_WEBHOOK_SECRET: 'secreto-de-prueba' },
      headers: { 'ycloud-signature': 't=1700000000,s=deadbeef' }, espera: [401, 403] },
    // UnifyPort (TikTok por QR): HMAC-SHA256 sobre `timestamp + "." + rawBody`
    // en X-Device-Signature, con ventana anti-replay de 5 min. Una firma sin
    // formato de 64 hex se rechaza antes de comparar.
    { archivo: 'routes/unifyportWebhook.js', mount: '/api/webhooks/unifyport', ruta: '/',
      env: { UNIFYPORT_SIGNING_SECRET: 'secreto-de-prueba' },
      headers: { 'x-device-signature': 'deadbeef', 'x-device-timestamp': '1700000000' },
      espera: [401] },
    { archivo: 'routes/zernioWebhook.js', mount: '/api/webhooks/zernio', ruta: '/',
      env: { ZERNIO_WEBHOOK_SECRET: 'secreto-de-prueba' },
      headers: { 'x-zernio-signature': 'deadbeef' }, espera: [401, 403] },
    { archivo: 'routes/webhooks-email.js', mount: '/api/webhooks', ruta: '/email',
      env: { RESEND_WEBHOOK_SECRET: 'secreto-de-prueba' },
      headers: { 'svix-id': 'msg_1', 'svix-timestamp': '1700000000',
                 'svix-signature': 'v1,deadbeef' },
      // Resend exige 200 para no reintentar: descarta el payload y contesta OK.
      espera: [200] },
    { archivo: 'routes/lineWebhook.js', mount: '/api/line/webhook', ruta: '/',
      env: { LINE_CHANNEL_SECRET: 'secreto-de-prueba' },
      headers: { 'x-line-signature': 'deadbeef' },
      // LINE reintenta en bucle con no-200: descarta y contesta OK.
      espera: [200] },
    { archivo: 'routes/telegramWebhook.js', mount: '/api/telegram/webhook', ruta: '/',
      env: { TELEGRAM_WEBHOOK_SECRET: 'secreto-de-prueba' },
      headers: { 'x-telegram-bot-api-secret-token': 'token-invalido' },
      // Telegram reintenta en bucle con no-200: descarta y contesta OK.
      espera: [200] },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', ruta: '/messenger',
      env: { META_APP_SECRET: 'secreto-de-prueba' },
      headers: { 'x-hub-signature-256': 'sha256=deadbeef' }, espera: [401, 403] },
    { archivo: 'routes/webhooks-multi.js', mount: '/api/webhooks', ruta: '/360dialog',
      env: { DIALOG360_WEBHOOK_SECRET: 'secreto-de-prueba', DIALOG360_API_KEY: 'key' },
      headers: { 'x-360dialog-token': 'token-invalido' }, espera: [401, 403] },
    // ed25519: clave publica configurada, firma hecha con OTRA clave privada.
    { archivo: 'routes/telnyxWebhook.js', mount: '/api/telnyx/webhook', ruta: '/',
      env: { TELNYX_PUBLIC_KEY: PUB_PRUEBA.toString('base64') },
      headers: { 'telnyx-signature-ed25519': firmaAjena(`${TS}|{}`).toString('base64'),
                 'telnyx-timestamp': TS }, espera: [401, 403] },
    { archivo: 'routes/discordWebhook.js', mount: '/api/discord/webhook', ruta: '/',
      env: { DISCORD_PUBLIC_KEY: PUB_PRUEBA.toString('hex') },
      headers: { 'x-signature-ed25519': firmaAjena(`${TS}{}`).toString('hex'),
                 'x-signature-timestamp': TS }, espera: [401, 403] },
    { archivo: 'routes/qqWebhook.js', mount: '/api/qq/webhook', ruta: '/',
      env: { QQ_APP_PUBLIC_KEY: PUB_PRUEBA.toString('hex') },
      // QQ responde 200 ANTES de verificar y descarta en silencio: familia B.
      // Como no procesa ni con el guard borrado, se exige ademas el aviso del
      // guard: si alguien lo elimina, el aviso desaparece y este test cae.
      headers: { 'x-signature-ed25519': firmaAjena('{}').toString('hex') }, espera: [200],
      esperaLog: /Invalid Ed25519 Signature/ },
        { archivo: 'routes/metaAuthRoutes.js', mount: '/api/meta/auth', ruta: '/deauthorize',
      env: { META_APP_SECRET: 'secreto-de-prueba' },
      body: '{"signed_request":"Zm9v.YmFy"}', headers: {}, espera: [400] },
    { archivo: 'routes/stripeWebhook.js', mount: '/api/webhooks/stripe', ruta: '/',
      env: { STRIPE_WEBHOOK_SECRET: 'whsec_prueba' },
      headers: { 'stripe-signature': 't=1700000000,v1=deadbeef' }, espera: [400, 401, 403] },
];

for (const caso of CON_SECRETO) {
    test(`${caso.archivo} ${caso.ruta} -- con secreto puesto, una firma falsa se rechaza`, async () => {
        const previos = {};
        for (const [k, v] of Object.entries(caso.env)) {
            previos[k] = process.env[k];
            process.env[k] = v;
        }
        try {
            const router = freshRequire(caso.archivo);
            const antes = procesados.length;

            // Captura de avisos: algunos guards rechazan en silencio (200 + drop)
            // y sin esto no hay forma de probar que el guard existio.
            const avisos = [];
            const warnOriginal = console.warn;
            console.warn = (...args) => { avisos.push(args.map(String).join(' ')); };
            let r;
            try {
                r = await pegar(router, caso.mount, 'POST', caso.ruta, { headers: caso.headers, body: caso.body });
            } finally {
                console.warn = warnOriginal;
            }

            if (caso.esperaLog) {
                assert.ok(
                    avisos.some((m) => caso.esperaLog.test(m)),
                    `el guard tiene que avisar el rechazo (${caso.esperaLog}); avisos: ${avisos.join(' | ').slice(0, 200)}`,
                );
            }

            assert.ok(
                caso.espera.includes(r.status),
                `firma falsa con secreto configurado: esperaba ${caso.espera.join('/')}, recibio ${r.status}: ${r.texto.slice(0, 90)}`,
            );
            assert.equal(procesados.length, antes, 'una firma falsa no puede procesar');
        } finally {
            for (const [k, v] of Object.entries(previos)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
        }
    });
}

/**
 * Archivos que parecen webhook y no lo son, con el motivo. Se restan de las
 * alarmas: una exclusion sin motivo es un agujero silencioso.
 */
const NO_SON_WEBHOOKS = {
    // Firma las peticiones SALIENTES a Binance/AstroPay; no recibe callbacks.
    'billing-portal.js': 'firma salidas (HMAC outbound), no recibe webhooks',
    // OAuth: el callback se protege con `state` firmado (ZN1), no con HMAC del
    // proveedor. Cubierto por tests/zernioOAuthStateSecret.test.js.
    'ghlOAuth.js': 'OAuth con state firmado, no es callback de proveedor',
    'zernioOAuthCallback.js': 'OAuth con state firmado, no es callback de proveedor',
};

test('ALARMA -- todo archivo con verificacion de webhook esta en el registro', () => {
    const dir = path.join(__dirname, '..', 'routes');
    const registrados = new Set(CASOS.map((c) => c.archivo.replace('routes/', '')));

    // Por CONTENIDO, no por nombre: un archivo nuevo con otro nombre (el mismo
    // patron de telnyxDialerRelay.js o manychat-bridge.js) tambien entra.
    const MARCADORES = /rawBody|timingSafeEqual|createHmac|verifyEd25519|verifySignature|constructEvent|x-hub-signature|x-signature|signature-ed25519|webhook_secret|WEBHOOK_SECRET/i;
    const detectados = fs.readdirSync(dir)
        .filter((f) => f.endsWith('.js'))
        .filter((f) => {
            const texto = fs.readFileSync(path.join(dir, f), 'utf8');
            return MARCADORES.test(texto);
        });

    const faltantes = detectados.filter((f) => !registrados.has(f) && !(f in NO_SON_WEBHOOKS));
    assert.deepEqual(
        faltantes, [],
        `archivo(s) con verificacion de webhook sin cubrir por MT1: ${faltantes.join(', ')}. ` +
        'Agregalo al registro de mt1-webhook-signatures.test.js y decidi su familia.',
    );
});

test('ALARMA -- todo webhook montado en index.js esta en el registro', () => {
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    const dir = path.join(__dirname, '..', 'routes');
    const registrados = new Set(CASOS.map((c) => c.archivo.replace('routes/', '')));

    // Prefijos de webhook (los de proveedor externo, no las APIs del comercio).
    const PREFIJOS = ['/api/webhooks', '/api/telnyx', '/api/discord/webhook', '/api/line/webhook',
        '/api/kakao/webhook', '/api/qq/webhook', '/api/telegram/webhook', '/api/payments',
        '/api/manychat', '/api/zernio', '/api/ghl'];

    // identificador -> archivo: const X = require('./routes/archivo')
    const porIdent = new Map();
    for (const m of indexSrc.matchAll(/const\s+([A-Za-z0-9_]+)\s*=\s*require\('\.\/routes\/([^']+)'\)/g)) {
        porIdent.set(m[1], m[2].replace(/\.js$/, '') + '.js');
    }

    const archivosMontados = new Set();
    // app.use('<mount>', require('./routes/x'))
    for (const m of indexSrc.matchAll(/app\.use\('([^']+)',\s*require\('\.\/routes\/([^']+)'\)\)/g)) {
        if (PREFIJOS.some((p) => m[1].startsWith(p))) archivosMontados.add(m[2].replace(/\.js$/, '') + '.js');
    }
    // app.use('<mount>', identificador)
    for (const m of indexSrc.matchAll(/app\.use\('([^']+)',\s*([A-Za-z0-9_]+)\)/g)) {
        if (!PREFIJOS.some((p) => m[1].startsWith(p))) continue;
        const archivo = porIdent.get(m[2]);
        if (archivo) archivosMontados.add(archivo);
    }

    const faltantes = [...archivosMontados]
        .filter((f) => !registrados.has(f) && !(f in NO_SON_WEBHOOKS))
        .filter((f) => fs.existsSync(path.join(dir, f)));
    assert.deepEqual(
        faltantes, [],
        `webhook(s) montados en index.js sin cubrir por MT1: ${faltantes.join(', ')}.`,
    );
});

test('ALARMA -- el registro no apunta a archivos que no existen', () => {
    const dir = path.join(__dirname, '..', 'routes');
    for (const archivo of new Set(CASOS.map((c) => c.archivo.replace('routes/', '')))) {
        assert.ok(fs.existsSync(path.join(dir, archivo)), `el registro menciona ${archivo}, que no existe`);
    }
});

// Higiene: devolver el entorno. Sin esto, el modo produccion de este archivo
// se filtraba al siguiente en un runner sin aislamiento por archivo.
const { after } = require('node:test');
after(() => {
    if (NODE_ENV_ORIGINAL === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = NODE_ENV_ORIGINAL;
    if (ENCRYPTION_KEY_ORIGINAL === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = ENCRYPTION_KEY_ORIGINAL;
});
