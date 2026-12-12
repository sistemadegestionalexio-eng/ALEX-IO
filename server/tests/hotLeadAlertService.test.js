/**
 * tests/hotLeadAlertService.test.js — ítem 6 de docs/PENDIENTES-ALEXIO.md.
 *
 * Antes: handleHotLeadCheck marcaba hot_alerted=true ANTES de saber si había
 * un webhook o un owner_email configurados. Si no había ninguno, la alerta
 * se perdía en silencio y el lead quedaba marcado para siempre -- nunca
 * volvía a evaluarse aunque el dueño configurara el email después.
 *
 * Ahora: se busca la sesión (webhook_url/owner_email) ANTES de marcar nada.
 * Si no hay ningún destinatario, no se marca hot_alerted -- el lead queda
 * con su score real y hot_alerted=false, lo que permite reintentar en la
 * próxima evaluación.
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

function buildFakeSupabase({ lead, session, onUpdateHotAlerted }) {
    return {
        from(table) {
            if (table === 'leads') {
                return {
                    select: () => ({
                        eq: () => ({
                            eq: () => ({
                                maybeSingle: async () => ({ data: lead, error: null }),
                            }),
                        }),
                    }),
                    update: (payload) => ({
                        eq: (_col, _id) => {
                            onUpdateHotAlerted(payload.hot_alerted);
                            return Promise.resolve({ error: null });
                        },
                    }),
                };
            }
            if (table === 'whatsapp_sessions') {
                return {
                    select: () => ({
                        eq: () => ({
                            maybeSingle: async () => ({ data: session, error: null }),
                        }),
                    }),
                };
            }
            throw new Error(`tabla inesperada en el test: ${table}`);
        },
    };
}

test('comercio SIN webhook y SIN owner_email -- lead que supera 60 NO se marca hot_alerted', async () => {
    let updateLlamado = false;
    const fakeSupabase = buildFakeSupabase({
        lead: { id: 'lead_1', score: 50, hot_alerted: false, name: 'Cliente X' },
        session: { webhook_url: null, company_name: 'Negocio sin destinatario', owner_email: null },
        onUpdateHotAlerted: () => { updateLlamado = true; },
    });
    mockModule('services/supabaseClient.js', { supabase: fakeSupabase });
    mockModule('services/ownerNotifyService.js', { notifyOwner: async () => ({ success: false, error: 'no debería llamarse' }) });

    const { handleHotLeadCheck } = freshRequire('services/hotLeadAlertService.js');
    await handleHotLeadCheck('tenant_a', 'bot_sin_destinatario', '5491100000000@s.whatsapp.net', 75);

    assert.equal(updateLlamado, false, 'hot_alerted no debe tocarse si no hay a quién avisar -- debe poder reintentarse después');
});

test('comercio CON owner_email (sin webhook) -- lead que supera 60 SÍ se marca hot_alerted y se avisa por email', async () => {
    let hotAlertedGuardado = null;
    let emailEnviadoA = null;
    const fakeSupabase = buildFakeSupabase({
        lead: { id: 'lead_2', score: 50, hot_alerted: false, name: 'Cliente Y' },
        session: { webhook_url: null, company_name: 'Negocio con email', owner_email: 'dueno@negocio.com' },
        onUpdateHotAlerted: (v) => { hotAlertedGuardado = v; },
    });
    mockModule('services/supabaseClient.js', { supabase: fakeSupabase });
    mockModule('services/ownerNotifyService.js', {
        notifyOwner: async ({ to }) => { emailEnviadoA = to; return { success: true }; },
    });

    const { handleHotLeadCheck } = freshRequire('services/hotLeadAlertService.js');
    await handleHotLeadCheck('tenant_a', 'bot_con_email', '5491100000001@s.whatsapp.net', 80);

    assert.equal(hotAlertedGuardado, true, 'con un destinatario real, sí se marca hot_alerted');
    assert.equal(emailEnviadoA, 'dueno@negocio.com');
});

test('reintento: una vez configurado el email, la siguiente evaluación SÍ marca y avisa', async () => {
    // Mismo lead que en el primer test (hot_alerted seguía en false porque no
    // se tocó) -- ahora el comercio ya tiene owner_email configurado.
    let hotAlertedGuardado = null;
    let emailEnviadoA = null;
    const fakeSupabase = buildFakeSupabase({
        lead: { id: 'lead_1', score: 50, hot_alerted: false, name: 'Cliente X' },
        session: { webhook_url: null, company_name: 'Negocio recién configurado', owner_email: 'ahora-si@negocio.com' },
        onUpdateHotAlerted: (v) => { hotAlertedGuardado = v; },
    });
    mockModule('services/supabaseClient.js', { supabase: fakeSupabase });
    mockModule('services/ownerNotifyService.js', {
        notifyOwner: async ({ to }) => { emailEnviadoA = to; return { success: true }; },
    });

    const { handleHotLeadCheck } = freshRequire('services/hotLeadAlertService.js');
    await handleHotLeadCheck('tenant_a', 'bot_sin_destinatario', '5491100000000@s.whatsapp.net', 75);

    assert.equal(hotAlertedGuardado, true, 'al reintentar con un destinatario ya configurado, ahora sí se marca');
    assert.equal(emailEnviadoA, 'ahora-si@negocio.com');
});
