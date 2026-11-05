/**
 * scripts/run_due_course_reminders_demo.js
 *
 * Prueba cruzada real del despacho: inserta un recordatorio ya "vencido"
 * (scheduled_at en el pasado, notify_admin true) para el primer enrollee
 * ficticio sembrado por seed_course_enrollees_demo.js, y corre
 * processDueCourseReminders() para confirmar que manda WhatsApp, mail, y
 * avisa al administrador -- no solo que queda agendado.
 *
 * Requiere haber corrido seed_course_enrollees_demo.js antes.
 */
require('dotenv').config();
const { supabaseAdmin } = require('../services/supabaseClient');
const { processDueCourseReminders } = require('../services/courseReminderService');

const TENANT_ID = '3c7c45b2-337c-4bb9-9048-6ded5d969238';

(async () => {
    const { data: enrollee, error } = await supabaseAdmin
        .from('course_enrollees')
        .select('id, name, expires_at')
        .eq('tenant_id', TENANT_ID)
        .eq('name', 'Lucía Fernández')
        .maybeSingle();

    if (error || !enrollee) {
        console.error('❌ No se encontró el enrollee de prueba. Corré primero seed_course_enrollees_demo.js.', error?.message);
        process.exit(1);
    }

    const pastDate = new Date(Date.now() - 60 * 1000).toISOString(); // 1 minuto atrás

    const { data: reminder, error: insErr } = await supabaseAdmin
        .from('course_enrollee_reminders')
        .insert({
            enrollee_id: enrollee.id,
            scheduled_at: pastDate,
            channel: 'whatsapp',
            notify_admin: true,
            sent_at: null
        })
        .select('id')
        .single();

    if (insErr) {
        console.error('❌ Error insertando recordatorio de prueba:', insErr.message);
        process.exit(1);
    }

    console.log(`🧪 Recordatorio de prueba ${reminder.id} agendado en el pasado para ${enrollee.name} -- corriendo processDueCourseReminders()...`);
    await processDueCourseReminders();

    const { data: result } = await supabaseAdmin
        .from('course_enrollee_reminders')
        .select('id, sent_at, error, retry_count')
        .eq('id', reminder.id)
        .single();

    console.log('\n📋 Resultado:', JSON.stringify(result, null, 2));
    console.log(result?.sent_at ? '✅ Despachado.' : '⚠️ No se marcó como enviado -- revisar logs arriba.');
    process.exit(0);
})();
