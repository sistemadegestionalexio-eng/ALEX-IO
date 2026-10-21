/**
 * tests/moltbookPublishAudit.test.js — 21 octubre 2026
 *
 * Hallazgo real: 2 comentarios quedaron marcados 'posted' en
 * moltbook_agent_queue (la API de Moltbook respondió 2xx) pero nunca
 * aparecieron de verdad en el hilo (confirmado navegando directo a los
 * posts). dailyStressTestService.js's runMoltbookPublishAuditTest()
 * re-chequea diariamente los comentarios "posted" recientes contra el
 * mismo verifyCommentIsLive() que ya corre al aprobar un ítem.
 *
 * 21 octubre 2026 (segunda pasada): el dueño pidió explícitamente que
 * esto NUNCA llegue por mail y que el sistema se auto-corrija sin que
 * nadie tenga que intervenir -- pero sin romper la regla dura del
 * archivo (solo un humano, vía resolveMoltbookQueueItem('approve'),
 * puede publicar algo real). Resultado: un fantasma detectado encola UN
 * reintento en la misma cola de siempre (moltbook_agent_queue), nunca
 * publica directo desde el cron, y nunca aparece en ningún email.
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

function mockMoltbookAgentService({ verifyCommentIsLive, queueDraft }) {
    mockModule('services/moltbookAgentService.js', {
        verifyCommentIsLive,
        _internal: { queueDraft: queueDraft || (async () => null) }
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
            { id: 'q1', item_type: 'comment', target_post_id: 'post_a', target_post_title: 'Post A', draft_content: 'comentario real A', error_message: null },
            { id: 'q2', item_type: 'comment', target_post_id: 'post_b', target_post_title: 'Post B', draft_content: 'comentario real B', error_message: null }
        ],
        updateCalls
    );
    mockMoltbookAgentService({ verifyCommentIsLive: async () => true });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, true);
    assert.equal(result.checked, 2);
    assert.deepEqual(result.ghosts, []);
    assert.equal(updateCalls.length, 0, 'ninguno es fantasma -- no debe tocar la cola');
});

test('un comentario fantasma por primera vez -- se reporta, se encola UN reintento, nunca se publica directo', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    const updateCalls = [];
    mockSupabaseForAudit(
        [
            { id: 'q1', item_type: 'comment', target_post_id: 'post_a', target_post_title: 'Post A real', draft_content: 'comentario real A', error_message: null },
            { id: 'q_ghost', item_type: 'comment', target_post_id: 'post_ghost', target_post_title: 'Post Fantasma', draft_content: 'comentario fantasma', error_message: null }
        ],
        updateCalls
    );
    const queueDraftCalls = [];
    mockMoltbookAgentService({
        verifyCommentIsLive: async (postId) => postId !== 'post_ghost',
        queueDraft: async (params) => {
            queueDraftCalls.push(params);
            return { id: 'retry_1', ...params };
        }
    });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, false);
    assert.equal(result.checked, 2);
    assert.equal(result.ghosts.length, 1);
    assert.equal(result.ghosts[0].id, 'q_ghost');
    assert.equal(result.ghosts[0].title, 'Post Fantasma');

    assert.equal(queueDraftCalls.length, 1, 'se encoló exactamente un reintento -- nunca se publica directo desde el cron');
    assert.equal(queueDraftCalls[0].itemType, 'comment');
    assert.equal(queueDraftCalls[0].targetPostId, 'post_ghost');
    assert.equal(queueDraftCalls[0].draftContent, 'comentario fantasma');
    assert.match(queueDraftCalls[0].rationale, /Reintento autom/);

    assert.equal(updateCalls.length, 1, 'solo el fantasma se marca, el real no se toca');
    assert.equal(updateCalls[0].col, 'id');
    assert.equal(updateCalls[0].val, 'q_ghost');
    assert.match(updateCalls[0].payload.error_message, /Reintento encolado \(ítem retry_1\)/);
});

test('un comentario ya marcado fantasma antes -- NO vuelve a encolar un segundo reintento', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    const updateCalls = [];
    mockSupabaseForAudit(
        [
            {
                id: 'q_ghost',
                item_type: 'comment',
                target_post_id: 'post_ghost',
                target_post_title: 'Post Fantasma',
                draft_content: 'comentario fantasma',
                error_message: 'La API confirmó la publicación, pero el comentario no aparece en el hilo real. Reintento encolado (ítem retry_1) -- revisar en SuperAdmin.'
            }
        ],
        updateCalls
    );
    const queueDraftCalls = [];
    mockMoltbookAgentService({
        verifyCommentIsLive: async () => false,
        queueDraft: async (params) => { queueDraftCalls.push(params); return { id: 'retry_2', ...params }; }
    });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ghosts.length, 1, 'sigue reportado como fantasma');
    assert.equal(queueDraftCalls.length, 0, 'no se encola un segundo reintento sobre el mismo ítem');
    assert.equal(updateCalls.length, 0, 'no hay nada nuevo que escribir -- el error_message ya refleja el reintento pendiente');
});

test('un fantasma que se resuelve solo (demora de indexado) -- se limpia la advertencia, sin publicar nada', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    const updateCalls = [];
    mockSupabaseForAudit(
        [
            {
                id: 'q_resuelto',
                item_type: 'comment',
                target_post_id: 'post_x',
                target_post_title: 'Post que ya apareció',
                draft_content: 'comentario real',
                error_message: 'La API confirmó la publicación, pero el comentario no aparece en el hilo real. Reintento encolado (ítem retry_1) -- revisar en SuperAdmin.'
            }
        ],
        updateCalls
    );
    const queueDraftCalls = [];
    mockMoltbookAgentService({
        verifyCommentIsLive: async () => true,
        queueDraft: async (params) => { queueDraftCalls.push(params); return { id: 'retry_x' }; }
    });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.deepEqual(result.ghosts, []);
    assert.equal(queueDraftCalls.length, 0);
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].payload.error_message, null, 'se limpia la advertencia vieja');
});

test('si la consulta a Supabase falla, degrada a ok:null en vez de tirar la corrida entera', async () => {
    process.env.MOLTBOOK_API_KEY = 'test_key';
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: { from: () => { throw new Error('Supabase caído'); } }
    });
    mockMoltbookAgentService({ verifyCommentIsLive: async () => true });

    const { runMoltbookPublishAuditTest } = freshRequire('services/dailyStressTestService.js');
    const result = await runMoltbookPublishAuditTest();

    assert.equal(result.ok, null);
    assert.equal(result.ghosts.length, 0);
    assert.match(result.error, /Supabase caído/);
});

test('el email de alerta NUNCA menciona fantasmas de Moltbook -- pedido explícito del dueño', async () => {
    const { buildAlertEmail } = freshRequire('services/dailyStressTestService.js');
    const row = {
        overall_status: 'degraded',
        ai_providers: {},
        raw_details: {
            moltbook_publish_audit: { ok: false, checked: 2, ghosts: [{ id: 'q_ghost', title: 'Post Fantasma' }], error: null }
        }
    };
    const { text, html } = buildAlertEmail(row);
    assert.ok(!/[Mm]oltbook/.test(text), 'el texto del email no debe mencionar Moltbook');
    assert.ok(!/[Ff]antasma/.test(text), 'el texto del email no debe mencionar "fantasma"');
    assert.ok(!/[Mm]oltbook/.test(html));
});
