/**
 * tests/goHighLevelV2Opportunity.test.js — 21 octubre 2026
 *
 * Cierre del pendiente de la sección 56/138 de CLAUDE.md: GoHighLevel v2
 * (goHighLevelServiceV2.js) nunca creaba una oportunidad de pipeline para
 * leads HOT, a diferencia de v1 (goHighLevelService.js), que sí lo hace
 * desde siempre. Mismo patrón de mock que el resto del proyecto: axios
 * reemplazado vía require.cache, sin pegarle a ninguna API real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const CREDENTIALS = { ghlAccessToken: 'tok_real', ghlLocationId: 'loc_123' };

test.beforeEach(() => {
    delete process.env.GHL_PIPELINE_ID;
});

test('lead HOT + GHL_PIPELINE_ID configurado -> crea la oportunidad con el payload real', async () => {
    process.env.GHL_PIPELINE_ID = 'pipe_abc';
    const calls = [];
    mockModule('node_modules/axios', {
        post: async (url, body, opts) => {
            calls.push({ url, body, opts });
            if (url.endsWith('/contacts/upsert')) return { data: { contact: { id: 'contact_1' } } };
            return { data: {} };
        }
    });
    const GoHighLevelServiceV2 = freshRequire('services/goHighLevelServiceV2.js');

    await GoHighLevelServiceV2.syncContact('+5491100000000', { name: 'Marcela', temperature: 'HOT', score: 80 }, CREDENTIALS);

    const oppCall = calls.find(c => c.url.endsWith('/opportunities/'));
    assert.ok(oppCall, 'debe haber llamado al endpoint de oportunidades');
    assert.equal(oppCall.body.pipelineId, 'pipe_abc');
    assert.equal(oppCall.body.locationId, 'loc_123');
    assert.equal(oppCall.body.contactId, 'contact_1');
    assert.equal(oppCall.body.status, 'open');
    assert.ok(oppCall.body.name.includes('Marcela'));
});

test('lead WARM -> nunca llama al endpoint de oportunidades', async () => {
    process.env.GHL_PIPELINE_ID = 'pipe_abc';
    const calls = [];
    mockModule('node_modules/axios', {
        post: async (url, body) => {
            calls.push(url);
            if (url.endsWith('/contacts/upsert')) return { data: { contact: { id: 'contact_2' } } };
            return { data: {} };
        }
    });
    const GoHighLevelServiceV2 = freshRequire('services/goHighLevelServiceV2.js');

    await GoHighLevelServiceV2.syncContact('+5491100000000', { name: 'Pedro', temperature: 'WARM' }, CREDENTIALS);

    assert.ok(!calls.some(u => u.endsWith('/opportunities/')), 'un lead WARM no debe crear oportunidad');
});

test('lead HOT pero SIN GHL_PIPELINE_ID configurado -> se salta sin crashear', async () => {
    const calls = [];
    mockModule('node_modules/axios', {
        post: async (url) => {
            calls.push(url);
            if (url.endsWith('/contacts/upsert')) return { data: { contact: { id: 'contact_3' } } };
            return { data: {} };
        }
    });
    const GoHighLevelServiceV2 = freshRequire('services/goHighLevelServiceV2.js');

    const result = await GoHighLevelServiceV2.syncContact('+5491100000000', { name: 'Lucía', temperature: 'HOT' }, CREDENTIALS);

    assert.ok(result, 'el sync del contacto debe seguir funcionando igual');
    assert.ok(!calls.some(u => u.endsWith('/opportunities/')), 'sin pipelineId configurado no debe intentar crear la oportunidad');
});

test('la creación de oportunidad falla -> el sync del contacto no se rompe (catch silencioso)', async () => {
    process.env.GHL_PIPELINE_ID = 'pipe_abc';
    mockModule('node_modules/axios', {
        post: async (url) => {
            if (url.endsWith('/contacts/upsert')) return { data: { contact: { id: 'contact_4' } } };
            if (url.endsWith('/opportunities/')) throw new Error('GHL 500');
            return { data: {} };
        }
    });
    const GoHighLevelServiceV2 = freshRequire('services/goHighLevelServiceV2.js');

    const result = await GoHighLevelServiceV2.syncContact('+5491100000000', { name: 'Roberto', temperature: 'HOT' }, CREDENTIALS);

    assert.equal(result.contactId, 'contact_4', 'el contacto debe quedar sincronizado aunque la oportunidad falle');
});

test.after(() => {
    delete process.env.GHL_PIPELINE_ID;
    delete require.cache[require.resolve('axios')];
});
