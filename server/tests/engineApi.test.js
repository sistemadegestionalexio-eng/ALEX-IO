/**
 * tests/engineApi.test.js — API motor para Puentes Globales (Etapa 1,
 * ver CLAUDE.md sección sobre "API motor"). Cubre la lógica pura que no
 * depende de Supabase/red: el hash/verify de API keys
 * (utils/engineApiKeyHelper.js) y la derivación gratis de
 * evaluacion_del_turno/expiración de sesión (routes/engineApi.js).
 *
 * La verificación end-to-end real contra Supabase (crear sesión, mandar
 * turnos con idempotencia, terminar la sesión) se hace con un script
 * descartable aparte, no en esta suite — mismo criterio que el resto del
 * proyecto para rutas que necesitan datos reales de tenant/API key.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { generateApiKey, hashApiKey, verifyApiKey } = require('../utils/engineApiKeyHelper');
const { __testables } = require('../routes/engineApi');
const { buildTurnEvaluation, isSessionExpired } = __testables;

describe('engineApiKeyHelper', () => {
    test('generateApiKey produce una clave real y su hash verifica correctamente', () => {
        const { plainKey, keyHash, keyPrefix } = generateApiKey();
        assert.ok(plainKey.startsWith('eng_live_'));
        assert.ok(plainKey.length > 20);
        assert.equal(keyPrefix, plainKey.slice(0, 16));
        assert.equal(verifyApiKey(plainKey, keyHash), true);
    });

    test('verifyApiKey rechaza una clave incorrecta contra el hash real', () => {
        const { plainKey, keyHash } = generateApiKey();
        assert.equal(verifyApiKey(plainKey + 'x', keyHash), false);
        assert.equal(verifyApiKey('eng_live_otracosa', keyHash), false);
    });

    test('verifyApiKey nunca tira excepción con valores faltantes/corruptos', () => {
        assert.equal(verifyApiKey(null, 'abc'), false);
        assert.equal(verifyApiKey('abc', null), false);
        assert.equal(verifyApiKey(undefined, undefined), false);
    });

    test('hashApiKey es determinístico (mismo input -> mismo hash siempre)', () => {
        const { plainKey } = generateApiKey();
        assert.equal(hashApiKey(plainKey), hashApiKey(plainKey));
    });

    test('dos claves generadas nunca son iguales ni comparten hash', () => {
        const a = generateApiKey();
        const b = generateApiKey();
        assert.notEqual(a.plainKey, b.plainKey);
        assert.notEqual(a.keyHash, b.keyHash);
    });
});

describe('engineApi.__testables.isSessionExpired', () => {
    test('una sesión con expires_at en el futuro no está expirada', () => {
        assert.equal(isSessionExpired({ expires_at: new Date(Date.now() + 60_000).toISOString() }), false);
    });

    test('una sesión con expires_at en el pasado está expirada', () => {
        assert.equal(isSessionExpired({ expires_at: new Date(Date.now() - 60_000).toISOString() }), true);
    });
});

describe('engineApi.__testables.buildTurnEvaluation', () => {
    test('sin tool calls -> null (no hay nada gratis que derivar)', () => {
        assert.equal(buildTurnEvaluation([]), null);
        assert.equal(buildTurnEvaluation(undefined), null);
    });

    test('report_mistake registrado -> incluye el detalle real del error', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'report_mistake', args: {}, result: { recorded: true, mistake_type: 'structure', corrected_text: 'Versión mejor', explanation: 'Le faltó estructura STAR' } }
        ]);
        assert.deepEqual(evaluation.mistake, {
            mistake_type: 'structure',
            corrected_text: 'Versión mejor',
            explanation: 'Le faltó estructura STAR'
        });
    });

    test('report_mistake que falló al guardar (recorded:false) no se incluye', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'report_mistake', args: {}, result: { recorded: false, error: 'db error' } }
        ]);
        assert.equal(evaluation, null);
    });

    test('mark_round_complete (coach) con avance real -> advanced true + datos de la próxima ronda', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'mark_round_complete', args: {}, result: { advanced: true, next_round_title: 'Entrevista técnica avanzada', next_difficulty_tier: 'hard' } }
        ]);
        assert.equal(evaluation.advanced, true);
        assert.equal(evaluation.next_item_title, 'Entrevista técnica avanzada');
        assert.equal(evaluation.next_level, 'hard');
    });

    test('mark_round_complete (coach) sin próxima ronda disponible -> advanced false, sin datos inventados', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'mark_round_complete', args: {}, result: { advanced: false, message: 'última ronda' } }
        ]);
        assert.equal(evaluation.advanced, false);
        assert.equal(evaluation.next_item_title, undefined);
    });

    test('mark_lesson_complete (tutor) con avance real -> mismo campo product-agnóstico que coach', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'mark_lesson_complete', args: {}, result: { advanced: true, next_lesson_title: 'Pasado simple', next_cefr_level: 'B1' } }
        ]);
        assert.equal(evaluation.advanced, true);
        assert.equal(evaluation.next_item_title, 'Pasado simple');
        assert.equal(evaluation.next_level, 'B1');
    });

    test('mark_lesson_complete (tutor) sin próxima lección -> advanced false, sin datos inventados', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'mark_lesson_complete', args: {}, result: { advanced: false, message: 'última lección' } }
        ]);
        assert.equal(evaluation.advanced, false);
        assert.equal(evaluation.next_item_title, undefined);
    });

    test('ambas tools en el mismo turno se combinan en un solo objeto', () => {
        const evaluation = buildTurnEvaluation([
            { name: 'report_mistake', args: {}, result: { recorded: true, mistake_type: 'content', corrected_text: 'x', explanation: 'y' } },
            { name: 'mark_round_complete', args: {}, result: { advanced: true, next_round_title: 'Ronda 2', next_difficulty_tier: 'medium' } }
        ]);
        assert.ok(evaluation.mistake);
        assert.equal(evaluation.advanced, true);
    });
});
