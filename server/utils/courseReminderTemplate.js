/**
 * Plantilla del recordatorio de curso — función pura, sin dependencias.
 *
 * Vive acá y no en courseReminderService.js porque ese servicio arrastra
 * redis/adapterFactory y deja el event loop abierto: un test que lo requiera
 * pasa pero no termina, y `npm test` se cuelga. Una función de string no
 * necesita nada de eso.
 *
 * El texto por defecto es EXACTAMENTE el que estaba hardcodeado antes de que
 * la plantilla fuera configurable: con business_settings.course_reminder_message
 * en NULL, sale este y nada cambia para ningún tenant.
 */
const DEFAULT_COURSE_REMINDER =
    '🎓 Hola {nombre}, tu curso *{curso}* vence el *{fecha}*. Renovalo antes de esa fecha para no perder la vigencia.';

/**
 * Renderiza la plantilla.
 *
 * - Placeholder desconocido: queda literal (`{loquesea}` sale tal cual).
 *   Reemplazarlo por vacío escondería el error de carga; dejarlo a la vista lo
 *   hace evidente en el primer mensaje.
 * - Valor nulo o ausente: cadena vacía, nunca "undefined".
 * - Plantilla vacía, solo espacios, o que no es string: texto por defecto.
 */
function renderCourseReminder(template, vars) {
    const base = (typeof template === 'string' && template.trim()) ? template : DEFAULT_COURSE_REMINDER;
    return base.replace(/\{(\w+)\}/g, (match, key) => {
        if (!Object.prototype.hasOwnProperty.call(vars, key)) return match;
        const value = vars[key];
        return value == null ? '' : String(value);
    });
}

module.exports = { renderCourseReminder, DEFAULT_COURSE_REMINDER };
