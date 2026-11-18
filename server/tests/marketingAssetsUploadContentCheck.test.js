/**
 * tests/marketingAssetsUploadContentCheck.test.js — A3 (18 nov 2026,
 * corrección de verdict).
 *
 * El fix original de A3 validaba file.mimetype (lo que DECLARA el cliente),
 * no el contenido real del archivo -- un .html renombrado con nombre .png y
 * Content-Type: image/png pasaba igual. El fix corregido detecta el tipo
 * real por magic bytes (file-type) sobre el buffer, y rechaza si no coincide
 * con la whitelist jpeg/png/webp/gif.
 *
 * Round-trip HTTP real (app.listen(0) + fetch con FormData real), mismo
 * patrón que tests/adminRoutesAuth.test.js -- sin pegarle a Supabase real
 * (mockeado vía require.cache).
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

function buildApp() {
    const uploadedCalls = [];
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {},
        supabaseAdmin: {
            from: () => ({
                insert: () => ({
                    select: () => ({
                        single: async () => ({ data: { id: 'asset-1' }, error: null })
                    })
                })
            }),
            storage: {
                createBucket: async () => ({}),
                from: () => ({
                    upload: async (filePath, buffer, opts) => {
                        uploadedCalls.push({ filePath, opts });
                        return { error: null };
                    },
                    getPublicUrl: () => ({ data: { publicUrl: 'https://example.test/media/x' } })
                })
            }
        }
    });
    const router = freshRequire('routes/admin/marketingAssetsRoutes.js');
    const app = express();
    app.use(express.json());
    app.use('/api/admin/marketing-assets', router);
    return { app, uploadedCalls };
}

async function postImage(app, { filename, contentType, buffer }) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const form = new FormData();
        form.append('title', 'Oferta de prueba');
        form.append('captionTemplate', 'Texto de prueba {{link}}');
        form.append('image', new Blob([buffer], { type: contentType }), filename);
        const res = await fetch(`http://127.0.0.1:${port}/api/admin/marketing-assets`, {
            method: 'POST',
            body: form
        });
        const body = await res.json().catch(() => null);
        return { status: res.status, body };
    } finally {
        server.close();
    }
}

const REAL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('POST /marketing-assets -- un .html disfrazado de .png (nombre + mimetype) se rechaza con 400', async () => {
    const { app, uploadedCalls } = buildApp();
    const htmlBuffer = Buffer.from('<html><body><script>alert(1)</script></body></html>');
    const { status, body } = await postImage(app, {
        filename: 'oferta.png',
        contentType: 'image/png',
        buffer: htmlBuffer
    });
    assert.equal(status, 400);
    assert.match(body.error, /no es JPG, PNG, WEBP o GIF/i);
    assert.equal(uploadedCalls.length, 0, 'no debe llegar a subir nada al bucket');
});

test('POST /marketing-assets -- un PNG real pasa y se sube con el Content-Type DETECTADO', async () => {
    const { app, uploadedCalls } = buildApp();
    const realPng = Buffer.from(REAL_PNG_BASE64, 'base64');
    const { status, body } = await postImage(app, {
        filename: 'oferta.png',
        contentType: 'image/png',
        buffer: realPng
    });
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(uploadedCalls.length, 1);
    assert.equal(uploadedCalls[0].opts.contentType, 'image/png');
    assert.match(uploadedCalls[0].filePath, /\.png$/);
});
