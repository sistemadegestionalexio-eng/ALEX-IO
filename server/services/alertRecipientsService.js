/**
 * alertRecipientsService.js
 *
 * 21 octubre 2026: a quién avisar si algo se rompe (test de estrés
 * diario, auditoría de publicaciones de Moltbook) separado de quién
 * tiene ROL de SuperAdmin (SUPERADMIN_EMAILS, env var -- queda intacto,
 * sensible, no autoeditable desde la UI). Esto sí es editable desde
 * SuperAdmin -> Salud del Sistema, sin tocar Render.
 *
 * Fail-safe: si la tabla está vacía o no se puede leer (migración 70
 * todavía no corrida), cae de vuelta a getConfiguredAdminEmails() --
 * nunca se queda sin avisarle a nadie por falta de configuración.
 */
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('./supabaseClient');
const { getConfiguredAdminEmails } = require('../utils/adminConfig');

const db = () => supabaseAdmin || supabase;

async function getAlertRecipients() {
    if (!isSupabaseEnabled) return getConfiguredAdminEmails();
    try {
        const { data, error } = await db().from('alert_notification_recipients').select('email');
        if (error) throw error;
        if (data && data.length > 0) return data.map((r) => r.email);
    } catch (e) {
        console.warn('[AlertRecipients] No se pudo leer destinatarios dinámicos (¿falta correr 70_ALERT_NOTIFICATION_RECIPIENTS.sql?), usando SUPERADMIN_EMAILS como respaldo:', e.message);
    }
    return getConfiguredAdminEmails();
}

async function addAlertRecipient(email, addedBy) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) throw new Error('Email inválido');
    const { data, error } = await db()
        .from('alert_notification_recipients')
        .upsert({ email: clean, added_by: addedBy || null }, { onConflict: 'email' })
        .select()
        .single();
    if (error) throw error;
    return data;
}

async function removeAlertRecipient(email) {
    const clean = String(email || '').trim().toLowerCase();
    const { error } = await db().from('alert_notification_recipients').delete().eq('email', clean);
    if (error) throw error;
    return true;
}

module.exports = { getAlertRecipients, addAlertRecipient, removeAlertRecipient };
