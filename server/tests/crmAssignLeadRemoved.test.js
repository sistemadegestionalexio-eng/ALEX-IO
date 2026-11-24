/**
 * tests/crmAssignLeadRemoved.test.js — CRM2 (18 nov 2026).
 *
 * crm.assignLead() era un no-op ("la columna assigned_to no existe en
 * la BD actualmente, no se asigna") pero el endpoint respondía
 * `success: true` igual -- peor que no tenerlo, porque el dueño cree
 * que asignó el lead y nadie lo atiende. Decisión (justificada en el
 * commit de CRM2): eliminar el endpoint hasta implementarlo de
 * verdad, en vez de construir `assigned_to` ahora -- ningún frontend
 * lo llama hoy (confirmado por grep en client/src), e implementar
 * requiere una migración nueva justo mientras se está resolviendo un
 * incidente real de orden de despliegue de esquema (A17/A18).
 *
 * Criterio de aceptación (no estaba escrito en el registro, se define
 * acá): POST /api/crm/leads/:id/assign ya no existe (404 real, no un
 * 200 con success:true que no hizo nada), y crmProService.js ya no
 * exporta assignLead.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const crmRouter = require('../routes/crm.js');
const crmProService = require('../services/crmProService.js');

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: 'tenant-test-1' }; next(); });
    app.use('/api/crm', crmRouter);
    return app;
}

test('crmProService ya no exporta assignLead', () => {
    assert.equal(crmProService.assignLead, undefined);
});

test('POST /api/crm/leads/:id/assign -- 404 real, no un success:true falso', async () => {
    const app = buildApp();
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/crm/leads/lead-1/assign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: 'user-1' })
        });
        assert.equal(res.status, 404);
        const body = await res.json().catch(() => null);
        // Nunca debe responder success:true -- ese era exactamente el bug.
        assert.notEqual(body?.success, true);
    } finally {
        server.close();
    }
});
