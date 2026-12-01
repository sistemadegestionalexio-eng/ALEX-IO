/**
 * tests/crmProServiceChannelInference.test.js — 1 dic 2026.
 *
 * inferChannelFromInstanceId() es el fallback que se agregó después de
 * confirmar en producción que whatsapp_sessions solo cubre 8 de 30
 * instance_id distintos en `leads` -- el resto caía sin querer en el
 * default 'whatsapp' de getLeads(), aunque el instance_id ya delata el
 * canal real. Los casos de abajo son instance_id REALES vistos en la
 * base de producción (export del 1 dic 2026), no inventados.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { inferChannelFromInstanceId } = require('../services/crmProService');

test('instagram_tenant_superadmin_17841454140472656 -> instagram', () => {
    assert.equal(inferChannelFromInstanceId('instagram_tenant_superadmin_17841454140472656'), 'instagram');
});

test('multi_zernio_instagram_default -> instagram (contiene "instagram" aunque también tenga "multi_")', () => {
    assert.equal(inferChannelFromInstanceId('multi_zernio_instagram_default'), 'instagram');
});

test('multi_web_default / multi_web_web_user_... -> webchat', () => {
    assert.equal(inferChannelFromInstanceId('multi_web_default'), 'webchat');
    assert.equal(inferChannelFromInstanceId('multi_web_web_user_7obkplwg0'), 'webchat');
});

test('bot_soporte_dashboard -> webchat', () => {
    assert.equal(inferChannelFromInstanceId('bot_soporte_dashboard'), 'webchat');
});

test('outbound_dialer -> dialer (match exacto, no por substring)', () => {
    assert.equal(inferChannelFromInstanceId('outbound_dialer'), 'dialer');
});

test('v5_<uuid> genérico (bot de WhatsApp real) -> null, no inventa un canal', () => {
    // Estos son los que SÍ deben resolverse por whatsapp_sessions.provider,
    // no por este fallback -- un UUID random no delata nada por sí solo.
    assert.equal(inferChannelFromInstanceId('v5_a66cd677-34c2-45d8-897d-28df8f0797e3'), null);
    assert.equal(inferChannelFromInstanceId('0aa49c5e-0d8b-4a15-bd9d-89ca08bec25a'), null);
});

test('tiktok_* y kakao_*', () => {
    assert.equal(inferChannelFromInstanceId('tiktok_demo_123'), 'tiktok');
    assert.equal(inferChannelFromInstanceId('kakao_demo_123'), 'kakao');
});

test('null/undefined/vacío -> null, no tira', () => {
    assert.equal(inferChannelFromInstanceId(null), null);
    assert.equal(inferChannelFromInstanceId(undefined), null);
    assert.equal(inferChannelFromInstanceId(''), null);
});

test('mayúsculas no importan', () => {
    assert.equal(inferChannelFromInstanceId('INSTAGRAM_TEST'), 'instagram');
});
