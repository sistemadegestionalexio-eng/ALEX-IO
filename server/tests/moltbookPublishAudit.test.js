/**
 * tests/moltbookPublishAudit.test.js — 21 octubre 2026
 *
 * Hallazgo real: 2 comentarios quedaron marcados 'posted' en
 * moltbook_agent_queue (la API de Moltbook respondió 2xx) pero nunca
 * aparecieron de verdad en el hilo (confirmado navegando directo a los
 * posts). dailyStressTestService.js's runMoltbookPublishAuditTest()
 * re-chequea diariamente los comentarios "posted" recientes contra el
 * mismo verifyCommentIsLive() que ya corre al aprobar un ítem, y marca
 * cualquier "fantasma" encontrado -- sin publicar ni modificar nada en
 * Moltbook, solo lectura + un update de error_message en nuestra propia
 * cola.
 *
 * Mismo patrón que el resto de la suite: mock vía require.cache, sin
 * pegarle a ninguna API real ni a Supabase real.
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

/** Query builder que resuelve directo al awaitearlo (sin .single()), como lo usa runMoltbookPublishAuditTest. */
function makeSelectBuilder(rows) {
    const builder = {
        select() { return builder; },
        eq() { return builder; },
        in() { return builder; },
        is() { return builder; },
        not() { return builder; },
        gte() { return builder; },
        limit() { return Promise.resolve({ data: rows, error: null }); }
    };
    return builder;
}

function mockSupabaseForAudit(rows, updateCalls) {
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {
            from(table) {
                return {
                    select: () => makeSelectBuilder(rows),
                    update(payload) {
                        return {
                            eq(col, val) {
                                updateCalls.push({ table, payload, col, val });
                                return Promise.resolve({ error: null });
                            }
                        };
                    },
                    insert: async () => ({ error: null })
                };
            }
        }
    });
}

test('sin MOLTBOOK_API_KEY configurada -- no corre, devuelve ok:null con el motivo', async () => {
    delete process.env.MOLTBOOK_API_KEY;
    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();
    assert.equal(result.ok, null);
    assert.equal(result.checked, 0);
    assert.match(result.error, /MOLTBOOK_API_KEY/);
});

test('todos los comentarios recientes SÍ están visibles -- ok:true, sin fantasmas, sin tocar la cola', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    const updateCalls = [];
    mockSupabaseForAudit(
        [
            { id: 'q1', target_post_id: 'post_a', target_post_title: 'Post A', draft_content: 'comentario real A' },
            { id: 'q2', target_post_id: 'post_b', target_post_title: 'Post B', draft_content: 'comentario real B' }
        ],
        updateCalls
    );
    mockModule('services/moltbookAgentService.js', {
        verifyCommentIsLive: async () => true
    });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, true);
    assert.equal(result.checked, 2);
    assert.deepEqual(result.ghosts, []);
    assert.equal(updateCalls.length, 0, 'ninguno es fantasma -- no debe tocar la cola');
});

test('un comentario fantasma -- se reporta, se marca con la advertencia, y los demás se dejan igual', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    const updateCalls = [];
    mockSupabaseForAudit(
        [
            { id: 'q1', target_post_id: 'post_a', target_post_title: 'Post A real', draft_content: 'comentario real A' },
            { id: 'q_ghost', target_post_id: 'post_ghost', target_post_title: 'Post Fantasma', draft_content: 'comentario fantasma' }
        ],
        updateCalls
    );
    mockModule('services/moltbookAgentService.js', {
        verifyCommentIsLive: async (postId) => postId !== 'post_ghost'
    });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, false);
    assert.equal(result.checked, 2);
    assert.equal(result.ghosts.length, 1);
    assert.equal(result.ghosts[0].id, 'q_ghost');
    assert.equal(result.ghosts[0].title, 'Post Fantasma');

    assert.equal(updateCalls.length, 1, 'solo el fantasma se marca, el real no se toca');
    assert.equal(updateCalls[0].col, 'id');
    assert.equal(updateCalls[0].val, 'q_ghost');
    assert.match(updateCalls[0].payload.error_message, /no aparece en el hilo real/);
});

test('si la consulta a Supabase falla, degrada a ok:null en vez de tirar la corrida entera', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: { from: () => { throw new Error('Supabase caído'); } }
    });
    mockModule('services/moltbookAgentService.js', { verifyCommentIsLive: async () => true });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, null);
    assert.equal(result.ghosts.length, 0);
    assert.match(result.error, /Supabase caído/);
});

test('el email de alerta nombra el post fantasma cuando hay uno', async () => {
    const { buildAlertEmail } = freshRequire('services/dailyStressTestService.js');
    const row = {
        overall_status: 'degraded',
        ai_providers: {},
        raw_details: {
            moltbook_publish_audit: { ok: false, checked: 2, ghosts: [{ id: 'q_ghost', title: 'Post Fantasma' }], error: null }
        }
    };
    const { text } = buildAlertEmail(row);
    assert.ok(text.includes('Post Fantasma'), 'debe nombrar el post real donde se perdió el comentario');
    assert.ok(/Moltbook/.test(text));
});
