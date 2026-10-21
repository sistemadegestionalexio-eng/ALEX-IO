/**
 * tests/leadSearchService.test.js — 21 octubre 2026
 *
 * Buscador de Leads: 2 proveedores (Google Places API / Apify-LinkedIn)
 * + la lógica de cuota (50 leads gratis de por vida + créditos
 * compartidos con las campañas de Growth). Offline, sin pegarle a
 * ninguna API real -- mismo patrón de mock vía require.cache que el
 * resto del proyecto (ver tests/goHighLevelV2Opportunity.test.js).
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

test.beforeEach(() => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    delete process.env.APIFY_API_TOKEN;
    delete process.env.APIFY_LINKEDIN_ACTOR_ID;
});

test.after(() => {
    delete require.cache[require.resolve('axios')];
});

// --- searchGoogleMaps ---

test('searchGoogleMaps sin GOOGLE_PLACES_API_KEY -- tira error claro, no pega a ninguna API', async () => {
    const calls = [];
    mockModule('node_modules/axios', { post: async (...a) => { calls.push(a); return { data: {} }; } });
    const { searchGoogleMaps } = freshRequire('services/leadSearchService.js');

    await assert.rejects(() => searchGoogleMaps({ query: 'dentista' }), /GOOGLE_PLACES_API_KEY/);
    assert.equal(calls.length, 0);
});

test('searchGoogleMaps real -- mapea los campos y filtra los lugares sin teléfono', async () => {
    process.env.GOOGLE_PLACES_API_KEY = 'test_key';
    let capturedReq = null;
    mockModule('node_modules/axios', {
        post: async (url, body, opts) => {
            capturedReq = { url, body, opts };
            return {
                data: {
                    places: [
                        { displayName: { text: 'Dr. Pérez' }, internationalPhoneNumber: '+54 11 1234-5678', websiteUri: 'https://drperez.com', formattedAddress: 'Palermo, CABA' },
                        { displayName: { text: 'Sin teléfono SRL' }, websiteUri: 'https://x.com', formattedAddress: 'CABA' }
                    ]
                }
            };
        }
    });
    const { searchGoogleMaps } = freshRequire('services/leadSearchService.js');

    const results = await searchGoogleMaps({ query: 'dentista', location: 'Palermo, Buenos Aires' });

    assert.equal(capturedReq.url, 'https://places.googleapis.com/v1/places:searchText');
    assert.equal(capturedReq.body.textQuery, 'dentista en Palermo, Buenos Aires');
    assert.equal(capturedReq.opts.headers['X-Goog-Api-Key'], 'test_key');
    assert.match(capturedReq.opts.headers['X-Goog-FieldMask'], /internationalPhoneNumber/);

    assert.equal(results.length, 1, 'el lugar sin teléfono se filtra -- no sirve para WhatsApp');
    assert.deepEqual(results[0], {
        name: 'Dr. Pérez',
        phone: '+54 11 1234-5678',
        website: 'https://drperez.com',
        address: 'Palermo, CABA',
        source: 'google_maps'
    });
});

// --- searchLinkedinProfiles ---

test('searchLinkedinProfiles sin APIFY_API_TOKEN -- tira error claro, no pega a ninguna API', async () => {
    const calls = [];
    mockModule('node_modules/axios', { post: async (...a) => { calls.push(a); return { data: [] }; } });
    const { searchLinkedinProfiles } = freshRequire('services/leadSearchService.js');

    await assert.rejects(() => searchLinkedinProfiles({ query: 'gerente de RRHH' }), /APIFY_API_TOKEN/);
    assert.equal(calls.length, 0);
});

test('searchLinkedinProfiles real -- nunca trae teléfono (LinkedIn no lo expone en búsqueda pública)', async () => {
    process.env.APIFY_API_TOKEN = 'test_token';
    let capturedUrl = null;
    mockModule('node_modules/axios', {
        post: async (url) => {
            capturedUrl = url;
            return { data: [{ fullName: 'Lucía Gómez', profileUrl: 'https://linkedin.com/in/lucia', location: 'CABA', workEmail: 'lucia@empresa.com' }] };
        }
    });
    const { searchLinkedinProfiles } = freshRequire('services/leadSearchService.js');

    const results = await searchLinkedinProfiles({ query: 'gerente de RRHH' });

    assert.match(capturedUrl, /reapx~linkedin-lead-scraper/);
    assert.equal(results.length, 1);
    assert.equal(results[0].phone, null, 'LinkedIn jamás da teléfono -- por eso no se puede importar directo a una campaña de WhatsApp');
    assert.equal(results[0].name, 'Lucía Gómez');
    assert.equal(results[0].email, 'lucia@empresa.com');
    assert.equal(results[0].source, 'linkedin');
});

test('searchLinkedinProfiles respeta APIFY_LINKEDIN_ACTOR_ID si se configura otro proveedor', async () => {
    process.env.APIFY_API_TOKEN = 'test_token';
    process.env.APIFY_LINKEDIN_ACTOR_ID = 'otro~actor';
    let capturedUrl = null;
    mockModule('node_modules/axios', { post: async (url) => { capturedUrl = url; return { data: [] }; } });
    const { searchLinkedinProfiles } = freshRequire('services/leadSearchService.js');

    await searchLinkedinProfiles({ query: 'x' });
    assert.match(capturedUrl, /otro~actor/);
});

// --- consumeLeadSearchQuota / getLeadSearchStatus ---

function mockSupabase({ freeUsed = 0, creditsBalance = 0 } = {}) {
    const updates = { business_settings: [], users: [] };
    const state = { freeUsed, creditsBalance };
    const builder = (table) => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
            if (table === 'business_settings') return Promise.resolve({ data: { lead_search_free_leads_used: state.freeUsed } });
            if (table === 'users') return Promise.resolve({ data: { campaign_credits_balance: state.creditsBalance } });
            return Promise.resolve({ data: null });
        },
        upsert(payload) {
            updates.business_settings.push(payload);
            state.freeUsed = payload.lead_search_free_leads_used;
            return Promise.resolve({ error: null });
        },
        update(payload) {
            updates.users.push(payload);
            state.creditsBalance = payload.campaign_credits_balance;
            return { eq: () => Promise.resolve({ error: null }) };
        }
    });
    mockModule('services/supabaseClient.js', { supabase: { from: builder }, supabaseAdmin: null });
    return { updates, state };
}

test('consumeLeadSearchQuota -- tenant nuevo, todo entra en la cuota gratis', async () => {
    mockSupabase({ freeUsed: 0, creditsBalance: 0 });
    const { consumeLeadSearchQuota } = freshRequire('services/leadSearchService.js');

    const result = await consumeLeadSearchQuota('tenant_1', 10);

    assert.equal(result.allowed, 10);
    assert.equal(result.freeUsed, 10);
    assert.equal(result.paidUsed, 0);
    assert.equal(result.freeLeadsRemaining, 40);
});

test('consumeLeadSearchQuota -- cuota gratis casi agotada, el resto sale de créditos', async () => {
    const { updates } = mockSupabase({ freeUsed: 45, creditsBalance: 100 });
    const { consumeLeadSearchQuota } = freshRequire('services/leadSearchService.js');

    const result = await consumeLeadSearchQuota('tenant_1', 10);

    assert.equal(result.allowed, 10);
    assert.equal(result.freeUsed, 5, 'solo quedaban 5 gratis');
    assert.equal(result.paidUsed, 5, 'los otros 5 se pagan con créditos');
    assert.equal(result.creditsBalance, 95);
    assert.equal(updates.business_settings[0].lead_search_free_leads_used, 50);
    assert.equal(updates.users[0].campaign_credits_balance, 95);
});

test('consumeLeadSearchQuota -- sin cuota gratis y créditos insuficientes, se trunca a lo que se puede pagar', async () => {
    mockSupabase({ freeUsed: 50, creditsBalance: 3 });
    const { consumeLeadSearchQuota } = freshRequire('services/leadSearchService.js');

    const result = await consumeLeadSearchQuota('tenant_1', 10);

    assert.equal(result.allowed, 3, 'solo se pueden pagar 3 de los 10 pedidos');
    assert.equal(result.freeUsed, 0);
    assert.equal(result.paidUsed, 3);
    assert.equal(result.creditsBalance, 0);
});

test('consumeLeadSearchQuota -- sin cuota gratis ni créditos -> allowed:0, no escribe nada', async () => {
    const { updates } = mockSupabase({ freeUsed: 50, creditsBalance: 0 });
    const { consumeLeadSearchQuota } = freshRequire('services/leadSearchService.js');

    const result = await consumeLeadSearchQuota('tenant_1', 5);

    assert.equal(result.allowed, 0);
    assert.equal(updates.business_settings.length, 0);
    assert.equal(updates.users.length, 0);
});

test('getLeadSearchStatus -- refleja el estado real sin consumir nada', async () => {
    mockSupabase({ freeUsed: 12, creditsBalance: 40 });
    const { getLeadSearchStatus } = freshRequire('services/leadSearchService.js');

    const status = await getLeadSearchStatus('tenant_1');

    assert.deepEqual(status, {
        freeLeadsUsed: 12,
        freeLeadsRemaining: 38,
        freeLeadsLifetimeCap: 50,
        creditsBalance: 40
    });
});
