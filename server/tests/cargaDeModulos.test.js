/**
 * cargaDeModulos.test.js — TODO route/ y service/ tiene que cargar.
 *
 * Este test existe por un bug real: `routes/saas/unifyportRoutes.js` pedía
 * `../../utils/instanceOwnership` y el módulo está en `services/whatsapp/`.
 * `index.js` lo requiere al montar, así que la app NO arrancaba en Render y el
 * deploy quedó clavado en el commit anterior durante cuatro merges.
 *
 * Ningún test cargaba ese archivo, así que el suite estaba verde con la app
 * rota. Esto lo cubre: se corre en un subproceso (para no colgar el runner con
 * handles abiertos) y falla si algún módulo no carga.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

test('todos los modulos de routes/ y services/ cargan', () => {
    const script = path.join(__dirname, '_cargarModulos.js');
    const reportePath = path.join(os.tmpdir(), `carga-modulos-${process.pid}-${Date.now()}.json`);
    let codigo = 0;
    try {
        execFileSync(process.execPath, [script, reportePath], {
            cwd: path.join(__dirname, '..'),
            encoding: 'utf8',
            timeout: 120000,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
    } catch (err) {
        codigo = err.status;
    }

    let reporte;
    try {
        reporte = JSON.parse(fs.readFileSync(reportePath, 'utf8'));
    } catch (_) {
        assert.fail(`el cargador no dejó el reporte (exit ${codigo})`);
    } finally {
        try { fs.unlinkSync(reportePath); } catch (_) { /* nada */ }
    }

    assert.ok(reporte.total > 50, `esperaba decenas de módulos, cargó ${reporte.total}`);

    const detalle = reporte.inesperadas
        .map((f) => `  - ${f.archivo}: ${f.error}`)
        .join('\n');

    assert.deepEqual(
        reporte.inesperadas,
        [],
        `módulo(s) que NO cargan (la app no va a arrancar):\n${detalle}\n` +
        'Si es intencional, agregalo a CONOCIDAS en tests/_cargarModulos.js con el motivo.',
    );
    assert.equal(codigo, 0);
});
