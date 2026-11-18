/**
 * tests/whatsappSessionConflictMessage.test.js — BB2 (18 nov 2026, segundo
 * verdict del dueño).
 *
 * Evitar el daño (no borrar credenciales en 440) no alcanza si el panel no
 * puede distinguirlo de una caída de red cualquiera. Dos partes:
 *
 * 1. updateSessionStatus() guardaba `status` pero tiraba `extra.error` en
 *    silencio -- ningún mensaje explícito llegaba nunca al estado en
 *    memoria ni al evento de socket, sin importar qué caller lo pasara
 *    (ni siquiera la rama fatal/logout, que YA lo pasaba antes de hoy).
 * 2. El estado 'conflict' en sí (whatsappSaas.js) ya se cubre en
 *    whatsappDisconnectClassifier.test.js -- acá se cubre que el mensaje
 *    sobrevive el viaje completo: Map en memoria + evento de socket.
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

test('updateSessionStatus guarda extra.error en el Map en memoria (antes se tiraba en silencio)', async () => {
    mockModule('services/supabaseClient.js', { supabase: null, supabaseAdmin: null, isSupabaseEnabled: false });
    const { sessionStatus } = freshRequire('services/whatsapp/whatsappRuntimeState.js');
    const { updateSessionStatus } = freshRequire('services/whatsapp/sessionLifecycle.js');

    await updateSessionStatus('instance-conflict-1', 'conflict', {
        companyName: 'Test Co',
        error: 'El número está conectado en otro dispositivo. Cerrá la otra sesión o esperá unos minutos.'
    });

    const info = sessionStatus.get('instance-conflict-1');
    assert.equal(info.status, 'conflict');
    assert.equal(info.error, 'El número está conectado en otro dispositivo. Cerrá la otra sesión o esperá unos minutos.');
});

test('updateSessionStatus sin error -- el campo queda null, no undefined ni el mensaje de otra llamada previa', async () => {
    mockModule('services/supabaseClient.js', { supabase: null, supabaseAdmin: null, isSupabaseEnabled: false });
    const { sessionStatus } = freshRequire('services/whatsapp/whatsappRuntimeState.js');
    const { updateSessionStatus } = freshRequire('services/whatsapp/sessionLifecycle.js');

    await updateSessionStatus('instance-ok-1', 'online', { companyName: 'Test Co' });

    const info = sessionStatus.get('instance-ok-1');
    assert.equal(info.status, 'online');
    assert.equal(info.error, null);
});

test('updateSessionStatus emite el mensaje por socket (wa_status) a tenant y superadmin', async () => {
    mockModule('services/supabaseClient.js', { supabase: null, supabaseAdmin: null, isSupabaseEnabled: false });
    const { clientConfigs, setSocket } = freshRequire('services/whatsapp/whatsappRuntimeState.js');
    const { updateSessionStatus } = freshRequire('services/whatsapp/sessionLifecycle.js');

    clientConfigs.set('instance-conflict-2', { tenantId: 'tenant-abc' });

    const emitted = [];
    const fakeRoom = (room) => ({
        emit: (event, data) => emitted.push({ room, event, data })
    });
    setSocket({ to: fakeRoom });

    await updateSessionStatus('instance-conflict-2', 'conflict', {
        companyName: 'Test Co',
        error: 'El número está conectado en otro dispositivo. Cerrá la otra sesión o esperá unos minutos.'
    });

    const tenantEmit = emitted.find(e => e.room === 'tenant:tenant-abc' && e.event === 'wa_status');
    const superadminEmit = emitted.find(e => e.room === 'superadmin' && e.event === 'wa_status');

    assert.ok(tenantEmit, 'debe emitir wa_status a la room del tenant');
    assert.equal(tenantEmit.data.error, 'El número está conectado en otro dispositivo. Cerrá la otra sesión o esperá unos minutos.');
    assert.ok(superadminEmit, 'debe emitir wa_status a la room de superadmin');
    assert.equal(superadminEmit.data.error, tenantEmit.data.error);
});
