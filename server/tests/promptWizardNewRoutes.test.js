/**
 * tests/promptWizardNewRoutes.test.js — 12 dic 2026.
 *
 * Dos piezas nuevas del Prompt Wizard, pedidas explícitamente por el
 * dueño para que el wizard "entienda lo que quiere el lead" y permita
 * "corregir hasta conseguir el ideal":
 *
 *   1. POST /from-text — entrada natural vía el paquete standalone
 *      intent-compiler (servicio HTTP externo). Pre-llena los campos del
 *      wizard, nunca inventa un dato que el texto no dio (cae a 'Otro' +
 *      guarda el texto crudo en `extra` cuando no hay match confiable).
 *   2. POST /prompt-preview — loop de prueba: corre el prompt recién
 *      generado contra alexBrain.generateResponse con un mensaje de
 *      prueba, sin guardar nada.
 *
 * Mismo patrón de mock (require.cache) que el resto del proyecto.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function buildApp({ generateResponseImpl } = {}) {
    mockModule('services/alexBrain.js', {
        generateResponse: generateResponseImpl || (async () => ({ text: 'respuesta simulada' }))
    });
    mockModule('services/promptService.js', {
        savePromptVersion: async () => ({}),
        listPromptVersions: async () => ([]),
        promotePromptVersion: async () => ({}),
        archivePromptVersion: async () => ({}),
        allowedPromptStatuses: ['draft', 'active', 'archived']
    });
    const router = freshRequire('routes/saas/promptWizardRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: 'tenant_test' }; next(); });
    app.use('/api/saas', router);
    return app;
}

async function post(app, urlPath, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

// --- /prompt-preview ---

test('/prompt-preview -- llama a alexBrain con el prompt como customPrompt y devuelve la respuesta', async () => {
    let capturedConfig = null;
    const app = buildApp({
        generateResponseImpl: async ({ message, botConfig }) => {
            capturedConfig = botConfig;
            assert.equal(message, '¿tienen envío a domicilio?');
            return { text: 'Sí, hacemos envíos.' };
        }
    });
    const { status, body } = await post(app, '/api/saas/prompt-preview', {
        prompt: 'Sos el bot de una verdulería.',
        message: '¿tienen envío a domicilio?',
        businessName: 'Verdulería Don José'
    });
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.reply, 'Sí, hacemos envíos.');
    assert.equal(capturedConfig.customPrompt, 'Sos el bot de una verdulería.');
    assert.equal(capturedConfig.bot_name, 'Verdulería Don José');
});

test('/prompt-preview -- sin prompt o sin message responde 400', async () => {
    const app = buildApp();
    const r1 = await post(app, '/api/saas/prompt-preview', { message: 'hola' });
    assert.equal(r1.status, 400);
    const r2 = await post(app, '/api/saas/prompt-preview', { prompt: 'algo' });
    assert.equal(r2.status, 400);
});

test('/prompt-preview -- no persiste nada (no llama a savePromptVersion)', async () => {
    let saveWasCalled = false;
    mockModule('services/promptService.js', {
        savePromptVersion: async () => { saveWasCalled = true; return {}; },
        listPromptVersions: async () => ([]),
        promotePromptVersion: async () => ({}),
        archivePromptVersion: async () => ({}),
        allowedPromptStatuses: ['draft', 'active', 'archived']
    });
    mockModule('services/alexBrain.js', { generateResponse: async () => ({ text: 'ok' }) });
    const router = freshRequire('routes/saas/promptWizardRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: 'tenant_test' }; next(); });
    app.use('/api/saas', router);

    await post(app, '/api/saas/prompt-preview', { prompt: 'x', message: 'hola' });
    assert.equal(saveWasCalled, false);
});

// --- /from-text ---

test('/from-text -- sin INTENT_COMPILER_SERVICE_URL configurada responde 503 notConfigured', async () => {
    delete process.env.INTENT_COMPILER_SERVICE_URL;
    const app = buildApp();
    const { status, body } = await post(app, '/api/saas/from-text', { text: 'vendo repuestos de auto por whatsapp' });
    assert.equal(status, 503);
    assert.equal(body.notConfigured, true);
});

test('/from-text -- texto muy corto responde 400 sin llamar al servicio', async () => {
    process.env.INTENT_COMPILER_SERVICE_URL = 'http://fake-intent-compiler.local';
    const app = buildApp();
    const { status } = await post(app, '/api/saas/from-text', { text: 'hola' });
    assert.equal(status, 400);
    delete process.env.INTENT_COMPILER_SERVICE_URL;
});

test('/from-text -- mapea rubro/objetivo conocidos a las opciones cerradas del wizard', async (t) => {
    process.env.INTENT_COMPILER_SERVICE_URL = 'http://fake-intent-compiler.local';
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
        if (typeof url !== 'string' || !url.startsWith('http://fake-intent-compiler.local')) {
            return originalFetch(url, opts);
        }
        assert.equal(url, 'http://fake-intent-compiler.local/v1/compile');
        const sentBody = JSON.parse(opts.body);
        assert.equal(sentBody.target_system, 'alexio');
        return {
            ok: true,
            json: async () => ({
                ok: true,
                intent: { rubro: 'taller mecánico', objetivo: 'vender servicios del taller', tono: 'cercano', restricciones: [] }
            })
        };
    };
    t.after(() => { global.fetch = originalFetch; delete process.env.INTENT_COMPILER_SERVICE_URL; });

    const app = buildApp();
    const { status, body } = await post(app, '/api/saas/from-text', { text: 'tengo un taller mecánico y quiero vender más servicios por whatsapp' });
    assert.equal(status, 200);
    assert.equal(body.draft.businessType, 'Taller Mecánico/Reparación');
    assert.equal(body.draft.objective, 'Vender productos/servicios');
    assert.equal(body.draft.tone, 'cercano');
    assert.equal(body.blocked, false);
});

test('/from-text -- rubro sin match conocido cae a Otro y preserva el texto crudo en extra (nunca se inventa)', async (t) => {
    process.env.INTENT_COMPILER_SERVICE_URL = 'http://fake-intent-compiler.local';
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
        if (typeof url !== 'string' || !url.startsWith('http://fake-intent-compiler.local')) {
            return originalFetch(url, opts);
        }
        return {
            ok: true,
            json: async () => ({
                ok: true,
                intent: { rubro: 'cría artesanal de caracoles', objetivo: null, tono: null, restricciones: [] }
            })
        };
    };
    t.after(() => { global.fetch = originalFetch; delete process.env.INTENT_COMPILER_SERVICE_URL; });

    const app = buildApp();
    const { status, body } = await post(app, '/api/saas/from-text', { text: 'tengo un criadero artesanal de caracoles y quiero vender por whatsapp' });
    assert.equal(status, 200);
    assert.equal(body.draft.businessType, 'Otro');
    assert.ok(body.draft.extra.includes('cría artesanal de caracoles'));
});

test('/from-text -- gatekeeper bloqueado devuelve clarifyingQuestion y blocked:true', async (t) => {
    process.env.INTENT_COMPILER_SERVICE_URL = 'http://fake-intent-compiler.local';
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
        if (typeof url !== 'string' || !url.startsWith('http://fake-intent-compiler.local')) {
            return originalFetch(url, opts);
        }
        return {
            ok: true,
            json: async () => ({
                ok: false,
                clarifying_question: '¿Qué querés lograr con el bot?',
                intent: { rubro: null, objetivo: null, tono: null, restricciones: [] }
            })
        };
    };
    t.after(() => { global.fetch = originalFetch; delete process.env.INTENT_COMPILER_SERVICE_URL; });

    const app = buildApp();
    const { status, body } = await post(app, '/api/saas/from-text', { text: 'quiero un bot para mi negocio' });
    assert.equal(status, 200);
    assert.equal(body.blocked, true);
    assert.equal(body.clarifyingQuestion, '¿Qué querés lograr con el bot?');
});

test('/from-text -- si el servicio externo falla, responde 502 (nunca rompe el wizard manual)', async (t) => {
    process.env.INTENT_COMPILER_SERVICE_URL = 'http://fake-intent-compiler.local';
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
        if (typeof url !== 'string' || !url.startsWith('http://fake-intent-compiler.local')) {
            return originalFetch(url, opts);
        }
        return { ok: false, status: 500 };
    };
    t.after(() => { global.fetch = originalFetch; delete process.env.INTENT_COMPILER_SERVICE_URL; });

    const app = buildApp();
    const { status } = await post(app, '/api/saas/from-text', { text: 'vendo repuestos de auto por whatsapp' });
    assert.equal(status, 502);
});
