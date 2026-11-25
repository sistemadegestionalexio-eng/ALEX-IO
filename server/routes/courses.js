/**
 * server/routes/courses.js
 *
 * 5 nov 2026: CRUD mínimo de dashboard para course_enrollees -- antes de
 * esto, la única forma de cargar un alumno era el script de siembra
 * ficticia (scripts/seed_course_enrollees_demo.js). Reusa el motor ya
 * probado de courseReminderService.js (scheduleCourseReminders) para no
 * duplicar la lógica de agendar recordatorios.
 *
 * Usa supabaseAdmin directo (no getTenantDb) -- mismo patrón que ya usa
 * courseReminderService.js para esta tabla, porque
 * 77_COURSE_EXPIRY_REMINDERS.sql habilita RLS en course_enrollees sin
 * definir políticas para el rol autenticado normal (solo service_role
 * tiene acceso hoy).
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const { supabaseAdmin, supabase } = require('../services/supabaseClient');
const { authenticateTenant } = require('../middleware/auth');
const { scheduleCourseReminders, sendCourseRemindersNow } = require('../services/courseReminderService');
const { prepararLote, enTrozos } = require('../utils/courseEnrolleeBulk');
const { parseCsv } = require('../utils/csvParse');

// 25 nov 2026 (demo de recordatorios de curso): memoryStorage, mismo
// patrón que knowledgeRoutes.js/upload-media -- el archivo nunca toca
// disco, se parsea directo del buffer. 2MB alcanza de sobra para el
// tope de 500 filas de prepararLote().
const uploadCsv = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const db = () => supabaseAdmin || supabase;

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// GET /api/saas/courses/enrollees -- lista de alumnos del tenant, los que vencen antes primero.
router.get('/enrollees', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await db()
            .from('course_enrollees')
            .select('*')
            .eq('tenant_id', req.tenant.id)
            .order('expires_at', { ascending: true });
        if (error) throw error;
        res.json({ enrollees: data || [] });
    } catch (err) {
        console.error('[Courses Route] Error listando alumnos:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al obtener los alumnos') });
    }
});

// POST /api/saas/courses/enrollees -- alta de alumno + agenda sus recordatorios reales.
router.post('/enrollees', authenticateTenant, async (req, res) => {
    try {
        const { name, phone, email, course_name, expires_at, instance_id } = req.body;
        if (!name || !phone || !course_name || !expires_at) {
            return res.status(400).json({ error: 'name, phone, course_name y expires_at son requeridos' });
        }

        const { data, error } = await db()
            .from('course_enrollees')
            .insert({
                tenant_id: req.tenant.id,
                name,
                phone,
                email: email || null,
                course_name,
                expires_at,
                instance_id: instance_id || null
            })
            .select('*')
            .single();

        if (error) throw error;

        await scheduleCourseReminders(req.tenant.id, data.id, data.expires_at);

        res.status(201).json({ success: true, enrollee: data });
    } catch (err) {
        console.error('[Courses Route] Error creando alumno:', err.message);
        res.status(400).json({ error: safeError(err, 'Error al crear el alumno') });
    }
});

// POST /api/saas/courses/enrollees/bulk -- alta masiva. Una fila mala NO
// aborta el lote: se cargan las válidas y se reporta el detalle por línea.
// Acepta DOS formas de mandar el lote (25 nov 2026, demo): JSON normal
// ({ enrollees: [...] }) o un archivo CSV adjunto (multipart, campo
// "file", encabezados name,phone,email,course_name,expires_at,instance_id)
// -- uploadCsv.single('file') no hace nada si el request no es multipart,
// así que el camino JSON de siempre sigue exactamente igual.
//
// Nota de rendimiento (pendiente, ver bloques-cursos-2-y-3.md): agenda los
// recordatorios llamando a scheduleCourseReminders() por alumno, que lee
// business_settings cada vez. Con 200 alumnos son 200 lecturas extra. El
// camino correcto es calcular los inserts una sola vez por lote; se deja así
// porque primero se necesitaba la cobertura de tests del endpoint.
router.post('/enrollees/bulk', authenticateTenant, uploadCsv.single('file'), async (req, res) => {
    try {
        let enrollees = req.body.enrollees;
        if (req.file) {
            try {
                enrollees = parseCsv(req.file.buffer.toString('utf8'));
            } catch (csvErr) {
                return res.status(400).json({ error: `CSV inválido: ${csvErr.message}` });
            }
        } else if (typeof enrollees === 'string') {
            // multipart sin archivo (ej. un form que mandó "enrollees" como
            // campo de texto en vez de JSON) -- se intenta parsear; si no es
            // JSON válido, prepararLote lo rechaza igual más abajo.
            try { enrollees = JSON.parse(enrollees); } catch { /* deja que prepararLote lo rechace con un mensaje claro */ }
        }
        const preparado = prepararLote(enrollees);

        if (preparado.error) {
            return res.status(400).json({ error: preparado.error });
        }

        const { validas, resultados } = preparado;
        const creados = [];

        // Tope de 100 por INSERT para no armar un payload gigante.
        for (const trozo of enTrozos(validas, 100)) {
            const filas = trozo.map(v => ({ ...v.value, tenant_id: req.tenant.id }));
            const { data, error } = await db()
                .from('course_enrollees')
                .insert(filas)
                .select('*');

            if (error) {
                // El trozo entero falla: se marca cada línea y se sigue con el resto.
                for (const v of trozo) {
                    resultados[v.line] = { line: v.line, status: 'failed', reason: safeError(error, 'error al insertar') };
                }
                continue;
            }

            (data || []).forEach((row) => {
                const origen = trozo.find(v => v.value.phone === row.phone && v.value.course_name === row.course_name);
                const line = origen ? origen.line : null;
                if (line != null) resultados[line] = { line, status: 'created', id: row.id };
                creados.push(row);
            });
        }

        // Recordatorios: best-effort. Si falla, el alumno queda creado -- un
        // alumno sin recordatorio se puede re-agendar; uno borrado se pierde.
        let recordatoriosFallidos = 0;
        for (const row of creados) {
            try {
                await scheduleCourseReminders(req.tenant.id, row.id, row.expires_at);
            } catch (err) {
                recordatoriosFallidos++;
                console.error('[Courses Route] Falló el agendado de recordatorios para', row.id, err.message);
            }
        }

        const resumen = {
            total: enrollees.length,
            created: resultados.filter(r => r?.status === 'created').length,
            skipped: resultados.filter(r => r?.status === 'skipped').length,
            failed: resultados.filter(r => r?.status === 'failed').length,
            recordatorios_fallidos: recordatoriosFallidos,
            results: resultados.map((r, i) => r || { line: i, status: 'failed', reason: 'no procesada' }),
        };

        res.json(resumen);
    } catch (err) {
        console.error('[Courses Route] Error en carga masiva:', err.message);
        res.status(500).json({ error: safeError(err, 'Error en la carga masiva') });
    }
});

// PUT /api/saas/courses/enrollees/:id/deactivate -- da de baja al alumno
// y limpia los recordatorios todavía no enviados (mismo criterio que
// cancelAppointment() en appointmentService.js).
router.put('/enrollees/:id/deactivate', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await db()
            .from('course_enrollees')
            .update({ active: false, updated_at: new Date().toISOString() })
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id)
            .select('id')
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Alumno no encontrado' });

        await db().from('course_enrollee_reminders')
            .delete()
            .eq('enrollee_id', req.params.id)
            .is('sent_at', null);

        res.json({ success: true });
    } catch (err) {
        console.error('[Courses Route] Error desactivando alumno:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al desactivar el alumno') });
    }
});

// POST /api/saas/courses/enrollees/send-now -- botón de demo (25 nov
// 2026, pedido del dueño): manda YA todos los recordatorios pendientes
// del tenant, sin esperar la fecha programada ni el ciclo de 60s del
// processor automático. Sale un WhatsApp real a cada alumno con un
// recordatorio sin enviar -- no es para producción normal, es para
// mostrar el flujo completo en una presentación.
router.post('/enrollees/send-now', authenticateTenant, async (req, res) => {
    try {
        const resultado = await sendCourseRemindersNow(req.tenant.id);
        if (resultado === null) {
            // withLock devuelve null si ya hay un envío en curso para este
            // tenant (doble click) o si Redis no está disponible en
            // producción (fail-closed, ver utils/redisLock.js).
            return res.status(409).json({ error: 'Ya hay un envío en curso para este tenant (o Redis no está disponible) -- esperá unos segundos y probá de nuevo.' });
        }
        res.json({ success: true, ...resultado });
    } catch (err) {
        console.error('[Courses Route] Error en envío manual de recordatorios:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al enviar los recordatorios') });
    }
});

module.exports = router;
