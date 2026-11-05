/**
 * scripts/seed_course_enrollees_demo.js
 *
 * Base ficticia de ejemplo para probar el motor de recordatorios de curso
 * (ver sql/77_COURSE_EXPIRY_REMINDERS.sql y courseReminderService.js) --
 * pedido del dueño el 4 nov 2026 ("crea una base ficticia") para validar
 * la feature antes de que exista el tenant real "Capacitación FeBa".
 *
 * Usa el tenant de pruebas de esta sesión (el WhatsApp real del dueño),
 * mismo patrón que el resto de las pruebas end-to-end de este proyecto.
 * scheduleCourseReminders() solo agenda fechas futuras (por diseño, igual
 * que payment_reminders -- no se manda nada "ya vencido" al crear un
 * enrollee), así que esto deja los recordatorios agendados pero ninguno
 * vencido todavía. Para probar el despacho real, correr después
 * "node scripts/run_due_course_reminders_demo.js".
 *
 * Requiere haber corrido sql/77_COURSE_EXPIRY_REMINDERS.sql en Supabase
 * antes de ejecutar este script.
 */
require('dotenv').config();
const { supabaseAdmin } = require('../services/supabaseClient');
const { scheduleCourseReminders } = require('../services/courseReminderService');

const TENANT_ID = '3c7c45b2-337c-4bb9-9048-6ded5d969238';
const TEST_PHONE = process.env.SEED_TEST_PHONE || '+5491151043050'; // mismo número de prueba usado en el resto de la sesión

function daysFromNow(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10); // YYYY-MM-DD
}

const FICTITIOUS_ENROLLEES = [
    { name: 'Lucía Fernández', phone: TEST_PHONE, email: 'lucia.fernandez.demo@example.com', course_name: 'Seguridad e Higiene', expires_at: daysFromNow(2) },
    { name: 'Martín Gómez', phone: TEST_PHONE, email: 'martin.gomez.demo@example.com', course_name: 'Manipulación de Alimentos', expires_at: daysFromNow(10) },
    { name: 'Rocío Alvarez', phone: TEST_PHONE, email: 'rocio.alvarez.demo@example.com', course_name: 'Primeros Auxilios', expires_at: daysFromNow(35) },
    { name: 'Diego Torres', phone: TEST_PHONE, email: null, course_name: 'Manejo Defensivo', expires_at: daysFromNow(400) } // no vence pronto, no debería generar recordatorios activos
];

(async () => {
    console.log(`🧪 Sembrando ${FICTITIOUS_ENROLLEES.length} enrollees ficticios de "Capacitación FeBa" en el tenant ${TENANT_ID}...`);

    for (const enrollee of FICTITIOUS_ENROLLEES) {
        const { data, error } = await supabaseAdmin
            .from('course_enrollees')
            .insert({ tenant_id: TENANT_ID, ...enrollee })
            .select('id, name, expires_at')
            .single();

        if (error) {
            console.error(`❌ Error insertando ${enrollee.name}:`, error.message);
            continue;
        }

        console.log(`✅ ${data.name} (vence ${data.expires_at}) -- id ${data.id}`);
        await scheduleCourseReminders(TENANT_ID, data.id, data.expires_at);
    }

    const { data: reminders } = await supabaseAdmin
        .from('course_enrollee_reminders')
        .select('id, scheduled_at, notify_admin, course_enrollees(name, expires_at)')
        .order('scheduled_at', { ascending: true });

    console.log('\n📋 Recordatorios agendados:');
    for (const r of reminders || []) {
        console.log(`  - ${r.course_enrollees?.name}: ${r.scheduled_at}${r.notify_admin ? '  [avisa a admin]' : ''}`);
    }

    console.log('\nListo. Corré "node scripts/run_due_course_reminders_demo.js" para despachar los que ya estén vencidos.');
})();
