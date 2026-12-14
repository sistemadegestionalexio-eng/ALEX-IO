/**
 * promptWizardVoiceIntake.test.js — POST /api/saas/prompt-wizard/voice-intake
 *
 * Paso 1 del Prompt Wizard: el usuario habla o sube un audio, se transcribe
 * (pre-llena el formulario) y, si ya hay bot, se guarda en la base de
 * conocimiento (RAG). La ingesta es best-effort: sin instanceId o con una
 * instancia ajena, devuelve la transcripción y NO ingesta -- no es error.
 *
 * Multer se mockea (lee el stream del request: con un objeto plano se
 * colgaría) y se inyectan alexBrain/ragService/instanceOwnership.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const estado = {
    transcripcion: async () => ({ text: 'Somos una panadería en Palermo, hacemos pan de masa madre.' }),
    ingesta: async () => {},
    esDuenio: async () => true,
    archivo: { buffer: Buffer.from('audio-falso'), size: 12 },
};

function mockear(relativo, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relativo));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

const RUTA = require.resolve('../routes/saas/promptWizardRoutes.js');
delete require.cache[RUTA];
const router = require(RUTA);
const { voiceIntakeHandler, voiceIntakeDeps } = router;
const ingestadas = [];

voiceIntakeDeps.transcribeAudio = (...args) => estado.transcripcion(...args);
voiceIntakeDeps.ingestDocument = async (...args) => { ingestadas.push(args); return estado.ingesta(...args); };
voiceIntakeDeps.verifyInstanceOwnership = (...args) => estado.esDuenio(...args);

// Se llama al handler directo (sin Express ni multer): asi el test mide la
// logica del endpoint y no el parser multipart.
async function llamar({ tenant = { id: 't_1' }, instanceId, archivo = { buffer: Buffer.from('x'), size: 8 } } = {}) {
    const req = {
        tenant,
        body: instanceId === undefined ? {} : { instanceId },
        file: archivo || undefined,
    };
    // Como el handler real -- Express responde 200 cuando se llama .json()
    // sin pasar antes por .status() -- el mock tiene que arrancar en 200,
    // no en null, o cualquier camino de éxito (que no llama .status())
    // queda con codigo=null para siempre y el assert explota solo.
    let codigo = 200;
    let cuerpo = null;
    let resolver;
    const listo = new Promise((r) => { resolver = r; });
    const res = {
        status(c) { codigo = c; return res; },
        json(b) { cuerpo = b; resolver(); return res; },
    };
    Promise.resolve(voiceIntakeHandler(req, res)).catch((e) => { cuerpo = { error: String(e && e.message) }; resolver(); });
    await Promise.race([listo, new Promise((r) => setTimeout(r, 3000))]);
    return { codigo, cuerpo };
}

const TRANSCRIPCION_OK = 'Somos una panadería en Palermo, hacemos pan de masa madre.';

test('1 · sin tenant -> 403', async () => {
    ingestadas.length = 0;
    // null, no undefined: en destructuring, un valor undefined dispara el
    // default ({id:'t_1'}) -- con null el tenant llega realmente vacío.
    const r = await llamar({ tenant: null });
    assert.equal(r.codigo, 403);
    assert.equal(ingestadas.length, 0);
});

test('2 · sin archivo -> 400', async () => {
    ingestadas.length = 0;
    const r = await llamar({ archivo: null });
    assert.equal(r.codigo, 400);
    assert.match(r.cuerpo.error, /No se recibió audio/i);
});

test('3 · la transcripción falla -> 502 con mensaje limpio', async () => {
    ingestadas.length = 0;
    estado.transcripcion = async () => { throw new Error('openai: invalid_api_key sk-abc123'); };
    try {
        const r = await llamar();
        assert.equal(r.codigo, 502);
        assert.doesNotMatch(JSON.stringify(r.cuerpo), /sk-abc123/, 'no puede filtrar el mensaje crudo del proveedor');
    } finally {
        estado.transcripcion = async () => ({ text: TRANSCRIPCION_OK });
    }
});

test('4 · transcripción vacía o muy corta -> 400', async () => {
    ingestadas.length = 0;
    estado.transcripcion = async () => ({ text: '   hola   ' });
    try {
        const r = await llamar();
        assert.equal(r.codigo, 400);
        assert.match(r.cuerpo.error, /No se entendió/i);
        assert.equal(ingestadas.length, 0);
    } finally {
        estado.transcripcion = async () => ({ text: TRANSCRIPCION_OK });
    }
});

test('5 · transcripción OK y SIN instanceId -> 200 con ragIngested:false', async () => {
    ingestadas.length = 0;
    const r = await llamar({ instanceId: undefined });
    assert.equal(r.codigo, 200);
    assert.equal(r.cuerpo.text, TRANSCRIPCION_OK);
    assert.equal(r.cuerpo.ragIngested, false);
    assert.equal(ingestadas.length, 0, 'sin bot no se ingesta nada');
});

test('6 · instanceId de OTRO tenant -> 200, ragIngested:false, no ingesta', async () => {
    ingestadas.length = 0;
    estado.esDuenio = async () => false;
    try {
        const r = await llamar({ instanceId: 'inst_ajena' });
        assert.equal(r.codigo, 200);
        assert.equal(r.cuerpo.ragIngested, false);
        assert.equal(ingestadas.length, 0);
    } finally {
        estado.esDuenio = async () => true;
    }
});

test('7 · instanceId válido -> 200, ragIngested:true, nombre con timestamp', async () => {
    ingestadas.length = 0;
    const r = await llamar({ instanceId: 'inst_1' });
    assert.equal(r.codigo, 200);
    assert.equal(r.cuerpo.ragIngested, true);
    assert.equal(ingestadas.length, 1);

    const [tenantId, instanceId, documentName, texto] = ingestadas[0];
    assert.equal(tenantId, 't_1');
    assert.equal(instanceId, 'inst_1');
    assert.equal(texto, TRANSCRIPCION_OK);
    assert.match(documentName, /^Nota de voz \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.txt$/,
        'el nombre tiene que llevar timestamp para no pisar la nota anterior');
});

test('8 · la ingesta a RAG falla -> igual 200 con la transcripción', async () => {
    ingestadas.length = 0;
    estado.ingesta = async () => { throw new Error('embeddings caídos'); };
    try {
        const r = await llamar({ instanceId: 'inst_1' });
        assert.equal(r.codigo, 200);
        assert.equal(r.cuerpo.ragIngested, false);
        assert.equal(r.cuerpo.text, TRANSCRIPCION_OK, 'la transcripción se devuelve igual');
    } finally {
        estado.ingesta = async () => {};
    }
});
