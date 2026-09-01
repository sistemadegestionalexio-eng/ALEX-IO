const test = require('node:test');
const assert = require('node:assert/strict');

const { validateDraftAgainstWizardInput } = require('../services/hardValidator');

const BASE_BLOCKS = {
    role_personality: 'Sos el asistente de un taller mecánico.',
    mission: 'Ayudar al cliente a agendar un turno.',
    conversation_flow: 'Saludá, preguntá el problema, ofrecé un turno.',
    objection_handling: 'Si preguntan por precio, derivá a un humano.',
    format_rules: 'Mensajes cortos, máximo 2 párrafos.',
    restrictions: 'No inventar información.'
};

test('sin dato de precio confirmado, no dispara si el texto no menciona precio', () => {
    const result = validateDraftAgainstWizardInput(BASE_BLOCKS, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.passed, true);
    assert.deepEqual(result.violations, []);
});

test('sin precio confirmado, dispara critico si el texto menciona un monto', () => {
    const blocks = { ...BASE_BLOCKS, objection_handling: 'El servicio cuesta $15.000 según el modelo.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.passed, false);
    const finding = result.violations.find(v => v.rule === 'dato_inventado_precio');
    assert.ok(finding, 'debe reportar dato_inventado_precio');
    assert.equal(finding.severity, 'critico');
    assert.equal(finding.blockKey, 'objection_handling');
});

test('con precio CONFIRMADO, el mismo texto con monto NO dispara la regla de precio', () => {
    const blocks = { ...BASE_BLOCKS, objection_handling: 'El servicio cuesta $15.000, incluye mano de obra.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: '$15.000 incluye mano de obra' }, promo: { confirmed: null } });
    assert.equal(result.violations.some(v => v.rule === 'dato_inventado_precio'), false);
});

test('sin promo confirmada, dispara critico ante mención de "gratis"/"promoción"', () => {
    const blocks = { ...BASE_BLOCKS, restrictions: 'Ofrecemos una revisión gratis en la primera visita.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    const finding = result.violations.find(v => v.rule === 'dato_inventado_promo');
    assert.ok(finding, 'debe reportar dato_inventado_promo');
    assert.equal(finding.severity, 'critico');
});

test('sin promo confirmada, dispara critico ante "% off" (forma común de descuento)', () => {
    const blocks = { ...BASE_BLOCKS, restrictions: 'Tenemos 15% off este mes en todos los servicios.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    const finding = result.violations.find(v => v.rule === 'dato_inventado_promo');
    assert.ok(finding, 'debe reportar dato_inventado_promo ante "% off"');
});

test('un porcentaje sin relación con una oferta no dispara la regla de promo', () => {
    const blocks = { ...BASE_BLOCKS, restrictions: 'Aprobamos el 95% de los presupuestos que armamos.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.violations.some(v => v.rule === 'dato_inventado_promo'), false);
});

test('con promo CONFIRMADA, la misma mención no dispara la regla de promo', () => {
    const blocks = { ...BASE_BLOCKS, restrictions: 'Ofrecemos 20% off en la primera visita, válido hasta fin de mes.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: '20% off primera visita' } });
    assert.equal(result.violations.some(v => v.rule === 'dato_inventado_promo'), false);
});

test('sin link confirmado, dispara medio ante lenguaje de link de agenda', () => {
    const blocks = { ...BASE_BLOCKS, conversation_flow: 'Te mando el link para que reserves tu turno.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    const finding = result.violations.find(v => v.rule === 'dato_inventado_link_agenda');
    assert.ok(finding, 'debe reportar dato_inventado_link_agenda');
    assert.equal(finding.severity, 'medio');
});

test('con catalogLink real confirmado, el mismo lenguaje de link no dispara la regla', () => {
    const blocks = { ...BASE_BLOCKS, conversation_flow: 'Te mando el link para que veas el catálogo.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null }, catalogLink: 'https://tienda.example.com' });
    assert.equal(result.violations.some(v => v.rule === 'dato_inventado_link_agenda'), false);
});

test('bucle_insistencia queda inactivo si no hay retryPolicy en el wizardInput', () => {
    const blocks = { ...BASE_BLOCKS, mission: 'Si el cliente dice que no, siempre volvé a insistir con la oferta.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.violations.some(v => v.rule === 'bucle_insistencia'), false);
});

test('bucle_insistencia dispara critico cuando retryPolicy=no_insistir y el texto contradice eso', () => {
    const blocks = { ...BASE_BLOCKS, mission: 'Si el cliente dice que no, siempre volvé a insistir con la oferta.' };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null }, retryPolicy: 'no_insistir' });
    const finding = result.violations.find(v => v.rule === 'bucle_insistencia');
    assert.ok(finding, 'debe reportar bucle_insistencia');
    assert.equal(finding.severity, 'critico');
});

test('múltiples violaciones reales en distintos bloques se reportan todas juntas', () => {
    const blocks = {
        ...BASE_BLOCKS,
        objection_handling: 'Cuesta $10.000 el service básico.',
        restrictions: 'Tenemos 15% de descuento este mes.'
    };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.passed, false);
    assert.equal(result.violations.length, 2);
});

test('wizardInput undefined no rompe la función (fail-safe)', () => {
    const result = validateDraftAgainstWizardInput(BASE_BLOCKS, undefined);
    assert.equal(result.passed, true);
});

test('blocks con un bloque faltante/no-string no rompe la función', () => {
    const blocks = { ...BASE_BLOCKS, format_rules: null, restrictions: undefined };
    const result = validateDraftAgainstWizardInput(blocks, { pricing: { confirmed: null }, promo: { confirmed: null } });
    assert.equal(result.passed, true);
});
