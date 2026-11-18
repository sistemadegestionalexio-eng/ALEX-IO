/**
 * tests/whatsappMessageSync.test.js — BB1 (18 nov 2026, corrección de verdict).
 *
 * El guard de 'messages.upsert' en whatsappSaas.js pasó de lista blanca
 * (`type !== 'notify'` -> ignorar) a lista negra (`type === 'append'` ->
 * ignorar), extraída a services/whatsapp/messageSyncGuard.js. Este test
 * cubre exactamente el escenario que motivó el cambio: un upsert sin `type`,
 * o con un valor que Baileys todavía no documentó, NO debe dejar de
 * procesarse -- solo 'append' (historial de sync conocido) se ignora.
 *
 * Se testea el módulo del guard directamente (sin dependencias propias) en
 * vez de requerir whatsappSaas.js completo, que abre sockets reales de
 * Baileys/Express al cargarse.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert');

const { isHistoricalMessageSync } = require('../services/whatsapp/messageSyncGuard');

describe('BB1: whatsapp messages.upsert history-sync guard', () => {
    test('type "append" (historial conocido de Baileys) se ignora', () => {
        assert.strictEqual(isHistoricalMessageSync('append'), true);
    });

    test('upsert SIN type (campo ausente) SÍ se procesa', () => {
        assert.strictEqual(isHistoricalMessageSync(undefined), false);
    });

    test('type "notify" (mensaje nuevo real) SÍ se procesa', () => {
        assert.strictEqual(isHistoricalMessageSync('notify'), false);
    });

    test('un type desconocido/futuro de Baileys SÍ se procesa (lista negra, no blanca)', () => {
        assert.strictEqual(isHistoricalMessageSync('some_future_type_baileys_adds'), false);
    });
});
