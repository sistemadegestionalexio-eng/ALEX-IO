/**
 * server/services/courseReminderService.js
 *
 * Recordatorios de vencimiento de curso/capacitación sobre
 * `course_enrollees` -- clon deliberado de paymentReminderService.js, no
 * una generalización de esa función: mismo criterio ya aplicado en este
 * proyecto para loops/procesadores, cada feature tiene su propio archivo
 * (ver sql/77_COURSE_EXPIRY_REMINDERS.sql).
 *
 * Pedido del dueño (3 nov 2026): para un tenant, cargar usuarios que
 * hacen un curso que vence una vez por año -- recordatorio por WhatsApp Y
 * mail a cada usuario, más aviso al administrador del tenant.
 */
const { getAdapterByInstanceId } = require('./adapterFactory');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { whatsappSockets } = require('./whatsapp/whatsappRuntimeState');
const { verifyInstanceOwnership } = require('./whatsapp/instanceOwnership');
const { sendOwnerAlertEmail } = require('./emailChannel');
const { createNotification } = require('./notificationService');

const db = () => supabaseAdmin || supabase;

// Plantilla pura, sin dependencias (ver utils/courseReminderTemplate.js).
const { renderCourseReminder, DEFAULT_COURSE_REMINDER } = require('../utils/courseReminderTemplate');

/**
 * Agenda los recordatorios de un enrollee -- uno por cada offset
 * configurado en business_settings.course_reminder_days_before, antes
 * del vencimiento. El offset más chico (más cercano al vencimiento) es
 * el que además dispara el aviso al administrador.
 */
async function scheduleCourseReminders(tenantId, enrolleeId, expiresAt) {
    if (!enrolleeId || !expiresAt) return;

    const { data: settings } = await db()
        .from('business_settings')
        .select('course_reminder_days_before')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const daysBefore = (settings?.course_reminder_days_before && settings.course_reminder_days_before.length > 0)
        ? [...settings.course_reminder_days_before].sort((a, b) => a - b)
        : [30, 7, 1];

    const expires = new Date(`${expiresAt}T12:00:00`); // mediodía para evitar corrimiento de huso horario
    const now = new Date();
    const inserts = [];
    const closestOffset = daysBefore[0];

    for (const days of daysBefore) {
        const scheduledAt = new Date(expires.getTime() - days * 24 * 60 * 60 * 1000);
        if (scheduledAt > now) {
            inserts.push({
                enrollee_id: enrolleeId,
                scheduled_at: scheduledAt.toISOString(),
                channel: 'whatsapp',
                notify_admin: days === closestOffset,
                sent_at: null
            });
        }
    }

    if (inserts.length === 0) return;

    const { error } = await db().from('course_enrollee_reminders').insert(inserts);
    if (error) {
        console.error('[CourseReminderService] Error agendando recordatorios:', error.message);
    } else {
        console.log(`[CourseReminderService] Agendados ${inserts.length} recordatorios para el enrollee ${enrolleeId}`);
    }
}

async function getTenantTimezone(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db().from('business_settings').select('timezone').eq('tenant_id', tenantId).maybeSingle();
    const tz = data?.timezone || 'America/Mexico_City';
    cache.set(tenantId, tz);
    return tz;
}

const reminderTemplateCache = new Map();
async function getTenantReminderTemplate(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db()
        .from('business_settings')
        .select('course_reminder_message')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const template = data?.course_reminder_message || null;
    cache.set(tenantId, template);
    return template;
}

// Fallback cuando el enrollee no tiene instance_id propio -- el bot
// Baileys más reciente del tenant, mismo criterio ya aceptado en otros
// lugares del proyecto (GET /bots, paymentReminderService.js).
const fallbackInstanceCache = new Map();
async function getFallbackInstanceId(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db()
        .from('whatsapp_sessions')
        .select('instance_id, owner_email')
        .eq('tenant_id', tenantId)
        .eq('provider', 'baileys')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
    const result = { instanceId: data?.instance_id || null, ownerEmail: data?.owner_email || null };
    cache.set(tenantId, result);
    return result;
}

/**
 * Notifica al administrador del tenant que un usuario tiene el curso por
 * vencer -- mismo patrón de sendOwnerAlertEmail que la alerta de lead
 * caliente (ver hotLeadAlertService.js). Best-effort: si falla, se loguea
 * pero no bloquea el recordatorio al usuario.
 */
async function notifyTenantAdmin(tenantId, enrollee, ownerEmail) {
    if (!ownerEmail) {
        console.warn(`[CourseReminderService] Sin owner_email para el tenant ${tenantId} -- no se pudo avisar al administrador sobre ${enrollee.name}`);
        return;
    }

    const formattedExpiry = new Date(`${enrollee.expires_at}T12:00:00`).toLocaleDateString('es-MX', {
        day: '2-digit', month: '2-digit', year: 'numeric'
    });

    await sendOwnerAlertEmail({
        to: ownerEmail,
        tenantId,
        subject: `⏰ Curso por vencer: ${enrollee.name}`,
        html: `<p>El curso <strong>${enrollee.course_name}</strong> de <strong>${enrollee.name}</strong> (${enrollee.phone}${enrollee.email ? `, ${enrollee.email}` : ''}) vence el <strong>${formattedExpiry}</strong>.</p><p>Ya se le envió un recordatorio por WhatsApp/mail.</p>`,
        text: `El curso ${enrollee.course_name} de ${enrollee.name} (${enrollee.phone}) vence el ${formattedExpiry}. Ya se le envió un recordatorio.`
    });
}

const COURSE_REMINDERS_SELECT = `
    id,
    channel,
    scheduled_at,
    notify_admin,
    retry_count,
    course_enrollees (
        id,
        tenant_id,
        instance_id,
        name,
        phone,
        email,
        course_name,
        expires_at,
        active
    )
`;

/**
 * El envío de UN recordatorio -- extraído de processDueCourseReminders()
 * (25 nov 2026) para reusarlo también desde sendCourseRemindersNow()
 * (botón manual de demo, routes/courses.js), sin duplicar los ~150
 * líneas de manejo de errores/reintentos que ya tenían su propia
 * cobertura de tests (tests/courseReminderServiceErrorHandling.test.js).
 * Comportamiento idéntico al que tenía adentro del for -- ningún mensaje
 * de log ni ninguna rama cambió, solo se parametrizó por `rem` y se
 * devuelve si se envió de verdad (lo necesita el botón manual para
 * reportarle al dueño cuántos salieron).
 */
async function sendOneCourseReminder(rem, timezoneCache) {
    const enrollee = rem.course_enrollees;
    const now = new Date().toISOString();
    if (!enrollee || !enrollee.active) {
        // 18 nov 2026 (A18, tanda 3): no chequeaba `error` -- si
        // falla, este enrollee inactivo/huérfano se vuelve a traer
        // cada ciclo para siempre (no manda nada real, pero nunca
        // termina).
        const { error: inactiveErr } = await db().from('course_enrollee_reminders').update({ sent_at: now }).eq('id', rem.id);
        if (inactiveErr) {
            console.error(`[CourseReminderService] No se pudo marcar como enviado el recordatorio de enrollee inactivo/huérfano ${rem.id}:`, {
                message: inactiveErr.message, code: inactiveErr.code, details: inactiveErr.details, hint: inactiveErr.hint
            });
        }
        return { ok: false, skipped: true };
    }

    const tenantTimezone = await getTenantTimezone(enrollee.tenant_id, timezoneCache);
    const formattedExpiry = new Date(`${enrollee.expires_at}T12:00:00`)
        .toLocaleDateString('es-MX', { timeZone: tenantTimezone, day: '2-digit', month: '2-digit', year: 'numeric' });

    const reminderTemplate = await getTenantReminderTemplate(enrollee.tenant_id, reminderTemplateCache);
    const diasParaVencer = Math.max(
        0,
        Math.ceil((new Date(`${enrollee.expires_at}T12:00:00`).getTime() - Date.now()) / 86400000)
    );

    const msgText = renderCourseReminder(reminderTemplate, {
        nombre: enrollee.name,
        curso: enrollee.course_name,
        fecha: formattedExpiry,
        dias: diasParaVencer
    });

    let whatsappOk = false;
    try {
        const fallback = await getFallbackInstanceId(enrollee.tenant_id, fallbackInstanceCache);
        const instanceId = enrollee.instance_id || fallback.instanceId;
        if (!instanceId) throw new Error(`Sin instance_id para el tenant ${enrollee.tenant_id} y sin bot de WhatsApp disponible como fallback`);

        // Misma defensa en profundidad que paymentReminderService.js:
        // si enrollee.instance_id viene seteado, confirmar que esa
        // sesión pertenece de verdad al tenant antes de usarla.
        if (enrollee.instance_id) {
            const owns = await verifyInstanceOwnership(enrollee.instance_id, enrollee.tenant_id);
            if (!owns) throw new Error(`instance_id ${enrollee.instance_id} no pertenece al tenant ${enrollee.tenant_id} -- recordatorio bloqueado`);
        }

        const adapter = await getAdapterByInstanceId(instanceId, whatsappSockets);
        if (!adapter) throw new Error(`No se pudo obtener el adaptador para instanceId: ${instanceId}`);

        const cleanPhone = String(enrollee.phone).trim();
        await adapter.sendMessage(cleanPhone, msgText);
        whatsappOk = true;
        console.log(`[CourseReminderService] WhatsApp enviado a ${cleanPhone} (enrollee ${enrollee.id})`);
    } catch (err) {
        console.error(`[CourseReminderService] Falló el WhatsApp del recordatorio id ${rem.id}:`, err.message);
    }

    // Fallback/complemento por mail -- el pedido original fue
    // "mail y whatsapp", no uno u otro, así que se manda siempre
    // que haya email cargado (no solo cuando WhatsApp falla).
    //
    // 5 nov 2026 (verificación real end-to-end, hallazgo
    // confirmado): antes esto solo chequeaba `enrollee.email`
    // (¿hay una dirección cargada?), nunca si el envío mandó de
    // verdad -- un alumno cuyo WhatsApp fallara Y cuyo mail
    // rebotara (ej. dirección inválida) quedaba marcado
    // `sent_at` igual, sin error, sin reintento: nadie se
    // enteraba de que el aviso nunca le llegó. Ahora se trackea
    // el resultado real de cada canal.
    let emailOk = false;
    if (enrollee.email) {
        try {
            // 5 nov 2026: sendEmailReply() NUNCA tira excepción en un
            // error de la API de Resend -- lo atrapa adentro y
            // devuelve `{ success: false }` (promesa resuelta, no
            // rechazada). Un try/catch acá nunca se disparaba; hay
            // que leer `result.success` explícitamente.
            const { sendEmailReply } = require('./emailChannel');
            const result = await sendEmailReply({
                to: enrollee.email,
                subject: `Tu curso ${enrollee.course_name} vence pronto`,
                html: `<p>Hola ${enrollee.name},</p><p>Tu curso <strong>${enrollee.course_name}</strong> vence el <strong>${formattedExpiry}</strong>. Renovalo antes de esa fecha para no perder la vigencia.</p>`,
                text: msgText,
                tenantId: enrollee.tenant_id
            });
            emailOk = !!result?.success;
            if (!emailOk) {
                console.error(`[CourseReminderService] Falló el mail del recordatorio id ${rem.id}:`, result?.error);
            }
        } catch (emailErr) {
            console.error(`[CourseReminderService] Excepción mandando el mail del recordatorio id ${rem.id}:`, emailErr.message);
        }
    }

    if (!whatsappOk && !emailOk) {
        const MAX_RETRIES = 5;
        const retryCount = (rem.retry_count || 0) + 1;
        if (retryCount >= MAX_RETRIES) {
            console.error(`[CourseReminderService] Máximo de reintentos (${MAX_RETRIES}) alcanzado para ${rem.id}, se marca como fallido.`);
            // 18 nov 2026 (A18, tanda 3): el envío real YA falló acá
            // (ni WhatsApp ni email funcionaron) -- no hay riesgo de
            // reenvío si este update también falla, pero sin
            // loguearlo, el recordatorio reintenta para siempre más
            // allá de MAX_RETRIES.
            const { error: markFailedErr } = await db().from('course_enrollee_reminders').update({ sent_at: new Date().toISOString(), error: 'No se pudo enviar ni por WhatsApp ni por email' }).eq('id', rem.id);
            if (markFailedErr) {
                console.error(`[CourseReminderService] No se pudo marcar como fallido el recordatorio ${rem.id} tras agotar reintentos:`, {
                    message: markFailedErr.message, code: markFailedErr.code, details: markFailedErr.details, hint: markFailedErr.hint
                });
            }
        } else {
            // 18 nov 2026 (A18, tanda 3): idem -- si no se persiste,
            // el próximo ciclo demora en llegar a MAX_RETRIES, pero
            // no hay riesgo de reenvío (el envío de este ciclo ya
            // falló por los dos canales).
            const { error: retryIncErr } = await db().from('course_enrollee_reminders').update({ retry_count: retryCount }).eq('id', rem.id);
            if (retryIncErr) {
                console.error(`[CourseReminderService] No se pudo incrementar retry_count del recordatorio ${rem.id}:`, {
                    message: retryIncErr.message, code: retryIncErr.code, details: retryIncErr.details, hint: retryIncErr.hint
                });
            }
        }
        return { ok: false, skipped: false };
    }

    // 18 nov 2026 (A18, tanda 3 -- el sitio mas importante de este
    // archivo, mismo patron que reminderService.js): whatsappOk o
    // emailOk ya es true -- el aviso YA SALIO de verdad. Si este
    // update de sent_at falla en silencio, el proximo ciclo (60s)
    // vuelve a traer el MISMO recordatorio y lo reenvia (WhatsApp
    // y/o mail duplicado a un alumno real). No puede caer en el
    // camino de arriba (retry_count/max-retries), que es para
    // cuando el ENVIO fallo -- acá el envío funcionó, solo falló
    // guardar el estado.
    const { error: markSentErr } = await db().from('course_enrollee_reminders').update({ sent_at: new Date().toISOString() }).eq('id', rem.id);
    if (markSentErr) {
        console.error(`[CourseReminderService] Recordatorio ${rem.id} SE ENVIO pero no se pudo marcar sent_at -- riesgo de reenvio duplicado:`, {
            message: markSentErr.message, code: markSentErr.code, details: markSentErr.details, hint: markSentErr.hint, reminderId: rem.id
        });
        createNotification({
            tenantId: enrollee.tenant_id,
            type: 'course_reminder_mark_sent_failed',
            title: '⚠️ Recordatorio de curso enviado pero no se pudo registrar',
            message: `Se envió un recordatorio de vencimiento a ${enrollee.name} pero no se pudo marcar como enviado -- revisá que no se duplique en el próximo ciclo.`,
            link: 'courses'
        });
        return { ok: true, skipped: false };
    }

    if (rem.notify_admin) {
        try {
            const fallback = await getFallbackInstanceId(enrollee.tenant_id, fallbackInstanceCache);
            await notifyTenantAdmin(enrollee.tenant_id, enrollee, fallback.ownerEmail);
        } catch (adminErr) {
            console.error(`[CourseReminderService] Falló el aviso al administrador para ${rem.id}:`, adminErr.message);
        }
    }

    return { ok: true, skipped: false };
}

/**
 * Procesa los recordatorios de curso vencidos -- clon de
 * processDuePaymentReminders(), mismo lock/retry/manejo de errores.
 */
async function processDueCourseReminders() {
    return withLock(redis, 'course_reminder_processor', 250, async () => {
        const now = new Date().toISOString();

        const { data: reminders, error } = await db()
            .from('course_enrollee_reminders')
            .select(COURSE_REMINDERS_SELECT)
            .is('sent_at', null)
            .lte('scheduled_at', now)
            .limit(50);

        if (error) {
            console.error('[CourseReminderService] Falló la consulta de recordatorios vencidos:', error.message);
            return;
        }
        if (!reminders || reminders.length === 0) return;

        console.log(`[CourseReminderService] Procesando ${reminders.length} recordatorios de curso vencidos...`);

        const timezoneCache = new Map();
        for (const rem of reminders) {
            await sendOneCourseReminder(rem, timezoneCache);
        }
    });
}

/**
 * Fase demo (25 nov 2026, pedido del dueño para una presentación): a
 * diferencia de processDueCourseReminders(), IGNORA scheduled_at --
 * manda YA todos los recordatorios pendientes (sent_at IS NULL) de UN
 * tenant, aunque su fecha programada todavía no haya llegado. Mismo
 * envío real (sendOneCourseReminder), mismo manejo de errores/reintentos
 * -- lo único que cambia es qué filas se traen y que el lock es por
 * tenant, no global (así un dueño que toca el botón dos veces seguidas
 * no duplica el envío, pero tampoco bloquea al procesador automático ni
 * a otro tenant).
 *
 * `limit(200)` es a propósito bajo para una demo -- una base de prueba
 * real de producción con miles de pendientes no debería dispararse
 * entera con un solo click sin confirmación; eso queda para cuando esto
 * deje de ser una herramienta de demo.
 */
async function sendCourseRemindersNow(tenantId) {
    if (!tenantId) throw new Error('tenantId es requerido');

    return withLock(redis, `course_reminder_processor_manual_${tenantId}`, 250, async () => {
        const { data: reminders, error } = await db()
            .from('course_enrollee_reminders')
            .select(COURSE_REMINDERS_SELECT)
            .is('sent_at', null)
            .limit(200);

        if (error) {
            console.error('[CourseReminderService] Falló la consulta de recordatorios (envío manual):', error.message);
            throw new Error('No se pudieron consultar los recordatorios pendientes');
        }

        // La query no puede filtrar por tenant_id directo (vive en la
        // tabla relacionada, course_enrollees) -- se filtra el resultado.
        const propios = (reminders || []).filter((r) => r.course_enrollees?.tenant_id === tenantId);
        if (propios.length === 0) {
            return { total: 0, sent: 0, failed: 0 };
        }

        console.log(`[CourseReminderService] Envío manual (demo): ${propios.length} recordatorios pendientes del tenant ${tenantId}.`);

        const timezoneCache = new Map();
        let sent = 0;
        let failed = 0;
        for (const rem of propios) {
            const result = await sendOneCourseReminder(rem, timezoneCache);
            if (result.ok) sent++;
            else if (!result.skipped) failed++;
        }

        return { total: propios.length, sent, failed };
    });
}

let pollingInterval = null;
// 13 dic 2026: 60 s -> 5 min. Es un recordatorio de cursos: 5 minutos de
// granularidad es de sobra, y esta consulta pesa mucho más que el ping
// del watchdog (corre 1.440 veces por día contra la base).
function startCourseReminderProcessor(intervalMs = 300000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(processDueCourseReminders, intervalMs).unref();
    console.log(`[CourseReminderService] Procesador de recordatorios de curso iniciado (intervalo: ${intervalMs}ms)`);
}

function stopCourseReminderProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
    }
}

module.exports = {
    scheduleCourseReminders,
    processDueCourseReminders,
    sendCourseRemindersNow,
    startCourseReminderProcessor,
    stopCourseReminderProcessor,
    renderCourseReminder,
    DEFAULT_COURSE_REMINDER
};
