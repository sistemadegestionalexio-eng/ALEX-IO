/**
 * Plantilla del recordatorio de curso.
 *
 * Antes el texto estaba hardcodeado en processDueCourseReminders(). Ahora el
 * tenant puede escribir el suyo en business_settings.course_reminder_message.
 *
 * El test de regresión más importante es el primero: con la plantilla en NULL,
 * el mensaje tiene que ser EXACTAMENTE el de antes. Si ese test cambia de valor
 * esperado, alguien cambió el texto de todos los tenants sin querer.
 */
const test = require('node:test');
const assert = require('node:assert');
const {
    renderCourseReminder,
    DEFAULT_COURSE_REMINDER,
} = require('../utils/courseReminderTemplate');

const VARS = {
    nombre: 'Martina Ruiz',
    curso: 'Habilitación de conducir',
    fecha: '15/12/2026',
    dias: 30,
};

const TEXTO_DE_HOY =
    '🎓 Hola Martina Ruiz, tu curso *Habilitación de conducir* vence el *15/12/2026*. Renovalo antes de esa fecha para no perder la vigencia.';

test('REGRESIÓN: con plantilla NULL sale exactamente el texto de siempre', () => {
    assert.strictEqual(renderCourseReminder(null, VARS), TEXTO_DE_HOY);
});

test('el texto por defecto es el que estaba hardcodeado', () => {
    assert.strictEqual(
        DEFAULT_COURSE_REMINDER,
        '🎓 Hola {nombre}, tu curso *{curso}* vence el *{fecha}*. Renovalo antes de esa fecha para no perder la vigencia.'
    );
});

test('sustituye los cuatro placeholders', () => {
    const salida = renderCourseReminder(
        'Hola {nombre}: {curso} vence en {dias} días ({fecha}).',
        VARS
    );
    assert.strictEqual(salida, 'Hola Martina Ruiz: Habilitación de conducir vence en 30 días (15/12/2026).');
});

test('un placeholder desconocido queda literal, a la vista', () => {
    const salida = renderCourseReminder('Hola {nombre}, {loquesea}.', VARS);
    assert.strictEqual(salida, 'Hola Martina Ruiz, {loquesea}.');
});

test('nombre vacío se vuelve cadena vacía, nunca "undefined"', () => {
    const salida = renderCourseReminder('Hola {nombre}.', { ...VARS, nombre: '' });
    assert.strictEqual(salida, 'Hola .');
    assert.doesNotMatch(salida, /undefined|null/);
});

test('valores nulos se vuelven cadena vacía', () => {
    const salida = renderCourseReminder('Curso: {curso} / {dias}', { nombre: 'X', curso: null, dias: undefined });
    assert.strictEqual(salida, 'Curso:  / ');
});

test('plantilla vacía o de solo espacios usa el texto por defecto', () => {
    assert.strictEqual(renderCourseReminder('', VARS), TEXTO_DE_HOY);
    assert.strictEqual(renderCourseReminder('   \n  ', VARS), TEXTO_DE_HOY);
});

test('una plantilla que no es string usa el texto por defecto', () => {
    assert.strictEqual(renderCourseReminder(undefined, VARS), TEXTO_DE_HOY);
    assert.strictEqual(renderCourseReminder(123, VARS), TEXTO_DE_HOY);
});

test('no toca llaves que no son placeholders', () => {
    const salida = renderCourseReminder('Lista {1,2,3} y {nombre}', VARS);
    assert.strictEqual(salida, 'Lista {1,2,3} y Martina Ruiz');
});
