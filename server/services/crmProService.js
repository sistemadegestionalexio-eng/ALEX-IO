/**
 * crmProService.js
 * Core CRM service — queries reales a Supabase.
 * Reemplaza el fallback vacío que estaba en crm.js.
 */

const { supabase } = require('./supabaseClient');
const { Resend } = require('resend');

const resend = new Resend(process.env.RESEND_API_KEY || 're_dummy_key');

const VALID_STAGES = ['new', 'qualified', 'engaged', 'converted', 'lost'];

// ── Helpers ───────────────────────────────────────────────────────────────────

function mapTempToStage(temperature) {
    if (temperature === 'HOT')  return 'qualified';
    if (temperature === 'WARM') return 'engaged';
    return 'new';
}

function safeError(e, fallback = 'Error interno') {
    const isProd = process.env.NODE_ENV === 'production';
    return isProd ? fallback : (e.message || fallback);
}

// ── getLeads ──────────────────────────────────────────────────────────────────

async function getLeads(tenantId, { stage, search, limit = 50, offset = 0 } = {}) {
    let query = supabase
        .from('leads')
        .select('*', { count: 'exact' })
        .eq('tenant_id', tenantId)
        .order('score', { ascending: false })
        .range(offset, offset + limit - 1);

    if (stage && VALID_STAGES.includes(stage)) query = query.eq('stage', stage);
    if (search) query = query.or(`name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`);

    const { data, error, count } = await query;
    if (error) throw new Error(safeError(error));

    // Compute pipeline stats inline
    const hot   = data.filter(l => l.temperature === 'HOT').length;
    const warm  = data.filter(l => l.temperature === 'WARM').length;
    const cold  = data.filter(l => l.temperature === 'COLD').length;
    const convRate = count > 0 ? ((data.filter(l => l.stage === 'converted').length / count) * 100).toFixed(1) : '0.0';

    // 15 julio 2026: Alex Inclusive detecta perfiles de accesibilidad en
    // silencio (inclusiveProfileService.js), pero antes no había forma de
    // verlo ni corregirlo desde el CRM -- una sola query en batch por
    // remote_jid, no una por lead (evita N+1).
    const remoteJids = (data || []).map(l => l.remote_jid).filter(Boolean);
    let profilesByJid = {};
    if (remoteJids.length > 0) {
        const { data: profiles } = await supabase
            .from('user_accessibility_profiles')
            .select('user_identifier, profile_type, detection_confidence, manually_set')
            .eq('tenant_id', tenantId)
            .in('user_identifier', remoteJids);
        profilesByJid = Object.fromEntries((profiles || []).map(p => [p.user_identifier, p]));
    }

    const leadsWithAccessibility = (data || []).map(l => {
        const profile = profilesByJid[l.remote_jid];
        return {
            ...l,
            // 5 agosto 2026: `leads.last_message` nunca lo escribe ningún
            // proceso real (confirmado con grep -- solo existe la columna,
            // ver sql/09_FIX_LEADS_SCHEMA.sql) -- el frontend
            // (CrmProTab.jsx) espera un campo `lastMsg`, que acá nunca se
            // armaba (`select('*')` devuelve las columnas crudas), así que
            // "Último mensaje" mostraba siempre el fallback "Sin mensajes
            // registrados" para CUALQUIER lead, sin importar el canal.
            // Mismo fallback que ya usaba correctamente el otro endpoint de
            // leads (leadsAndBroadcast.js:576).
            lastMsg: l.last_message || l.summary || null,
            accessibility_profile_type: profile?.profile_type || 'standard',
            accessibility_confidence: profile?.detection_confidence || 0,
            accessibility_manually_set: !!profile?.manually_set
        };
    });

    return {
        leads: leadsWithAccessibility,
        total: count || 0,
        stats: { hot, warm, cold, conversionRate: convRate }
    };
}

// ── reviewDetectedAccessibility ──────────────────────────────────────────────
// El dueño confirma o rechaza el perfil de accesibilidad que Alex Inclusive
// detectó automáticamente por patrones de escritura (ver
// inclusiveProfileService.js). "confirmar" lo deja fijo (manually_set) para
// que analyzeAndUpdateProfile ya no lo reevalúe con cada mensaje nuevo;
// "rechazar" lo vuelve a 'standard', también fijo (para que no se vuelva a
// auto-detectar lo mismo al toque con el próximo mensaje).
async function reviewDetectedAccessibility(leadId, tenantId, action) {
    const { data: lead, error: fetchErr } = await supabase
        .from('leads').select('remote_jid, tenant_id').eq('id', leadId).eq('tenant_id', tenantId).single();
    if (fetchErr || !lead) throw new Error('Lead no encontrado');
    if (!lead.remote_jid) throw new Error('El lead no tiene remote_jid asociado');

    const inclusiveService = require('./inclusiveProfileService');

    if (action === 'reject') {
        // 15 julio 2026: NO se usa setManualProfile(..., 'standard') acá --
        // esa función pone manually_set:false para 'standard' a propósito,
        // pensada para "sacar el tilde médico y volver a dejar que se
        // auto-detecte" (toggleMedicalFlag en CrmProTab.jsx). Para "rechazar
        // esta detección puntual" el objetivo es el opuesto: dejarlo FIJO
        // en standard para que Alex Inclusive no lo vuelva a marcar solo
        // con los próximos mensajes -- upsert directo, no setManualProfile.
        const { data, error } = await supabase
            .from('user_accessibility_profiles')
            .upsert({
                user_identifier: lead.remote_jid,
                tenant_id: tenantId,
                profile_type: 'standard',
                detection_confidence: 1,
                manually_set: true,
                updated_at: new Date().toISOString()
            }, { onConflict: 'user_identifier,tenant_id' })
            .select()
            .maybeSingle();
        if (error) throw new Error(safeError(error));
        return data;
    }
    if (action === 'confirm') {
        const current = await inclusiveService.getProfile(lead.remote_jid, tenantId);
        const detectedType = current?.profile_type && current.profile_type !== 'standard' ? current.profile_type : 'senior_dual';
        return inclusiveService.setManualProfile(lead.remote_jid, tenantId, detectedType);
    }
    throw new Error('action debe ser "confirm" o "reject"');
}

// ── getLeadDetail ─────────────────────────────────────────────────────────────

async function getLeadDetail(leadId, tenantId) {
    const { data: lead, error } = await supabase
        .from('leads')
        .select('*')
        .eq('id', leadId)
        .eq('tenant_id', tenantId)
        .single();

    if (error || !lead) throw new Error('Lead no encontrado');

    const { data: notes } = await supabase
        .from('lead_notes')
        .select('id, content, author_id, created_at')
        .eq('lead_id', leadId)
        .order('created_at', { ascending: false })
        .limit(20);

    return { ...lead, notes: notes || [] };
}

// ── upsertLeadPro ─────────────────────────────────────────────────────────────

async function upsertLeadPro({ tenant_id, remote_jid, instance_id, name, email, phone,
    temperature, score, summary, tags, stage }) {

    const resolvedStage = stage || mapTempToStage(temperature);

    // 1. Verificar si el lead ya existe para saber si es NUEVO
    const { data: existing } = await supabase
        .from('leads')
        .select('id')
        .eq('tenant_id', tenant_id)
        .eq('remote_jid', remote_jid)
        .single();

    const isNew = !existing;

    // 2. Insertar o actualizar el lead
    const { data, error } = await supabase
        .from('leads')
        .upsert({
            tenant_id,
            remote_jid,
            instance_id,
            name:        name    || 'Lead Anónimo',
            email:       email   || null,
            phone:       phone   || (remote_jid || '').split('@')[0],
            temperature: temperature || 'COLD',
            score:       score   || 0,
            summary:     summary || '',
            stage:       resolvedStage,
            tags:        tags    || [],
            updated_at:  new Date().toISOString()
        }, { onConflict: 'tenant_id,remote_jid' })
        .select()
        .single();

    if (error) throw new Error(safeError(error));

    // 3. Disparar alerta por Email si es NUEVO CLIENTE
    if (isNew && process.env.RESEND_API_KEY) {
        try {
            // Intentar obtener el email del dueño de la cuenta (tenant)
            const { data: user } = await supabase
                .from('users')
                .select('email')
                .eq('tenant_id', tenant_id)
                .limit(1)
                .single();

            const targetEmail = user?.email || process.env.ADMIN_EMAIL || 'alexio@gmail.com';

            // Cargar marca blanca si aplica
            const { getPartnerBranding } = require('./whiteLabelService');
            const branding = await getPartnerBranding(tenant_id);

            const brandName = branding?.name || 'ALEX IO';
            const brandLogo = branding?.logo_url || 'https://alexio.online/logo.png';
            const brandColor = branding?.primary_color || '#3B82F6';
            const brandDomain = branding?.custom_domain || 'alexio.online';

            await resend.emails.send({
                from: `${brandName} CRM <crm@${process.env.EMAIL_DOMAIN || 'alexio.online'}>`,
                to: targetEmail,
                subject: '🔥 ¡Tienes un nuevo Lead!',
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
                        <div style="background: ${brandColor}; padding: 20px; text-align: center;">
                            <img src="${brandLogo}" alt="${brandName}" style="max-height: 40px;">
                        </div>
                        <div style="padding: 24px; color: #1e293b;">
                            <h2 style="margin-top: 0; color: #0f172a;">¡Un nuevo cliente ha iniciado una conversación!</h2>
                            <p style="margin-bottom: 8px;"><strong>Nombre:</strong> ${name || 'Desconocido'}</p>
                            <p style="margin-bottom: 8px;"><strong>Teléfono:</strong> +${phone || (remote_jid || '').split('@')[0]}</p>
                            <p style="margin-bottom: 8px;"><strong>Canal:</strong> ${instance_id?.split('_')[0]?.toUpperCase() || 'WhatsApp'}</p>
                            <p style="margin-bottom: 24px;"><strong>Estado AI:</strong> ${temperature || 'COLD'}</p>
                            <a href="https://${brandDomain}/dashboard" style="display: inline-block; background: ${brandColor}; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: bold;">Abre tu CRM para responderle</a>
                        </div>
                    </div>
                `
            });
            console.log(`📧 [ALERTA] Email enviado a ${targetEmail} por nuevo lead: ${name || phone}`);
        } catch (emailErr) {
            console.error('❌ [ALERTA] No se pudo enviar el email:', emailErr.message);
        }
    }

    return data;
}

// ── moveStage ─────────────────────────────────────────────────────────────────

async function moveStage(leadId, stage, tenantId) {
    if (!VALID_STAGES.includes(stage)) throw new Error(`Etapa inválida: ${stage}`);

    const { data, error } = await supabase
        .from('leads')
        .update({ stage, updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('tenant_id', tenantId)
        .select()
        .single();

    if (error) throw new Error(safeError(error));
    return data;
}

// ── addNote ───────────────────────────────────────────────────────────────────

async function addNote(leadId, authorId, content, tenantId) {
    // Verify ownership before writing note
    const { data: lead } = await supabase
        .from('leads').select('id').eq('id', leadId).eq('tenant_id', tenantId).single();
    if (!lead) throw new Error('Lead no encontrado o sin permisos');

    const { data, error } = await supabase
        .from('lead_notes')
        .insert({ lead_id: leadId, author_id: authorId, content, tenant_id: tenantId })
        .select()
        .single();

    if (error) throw new Error(safeError(error));
    return data;
}

// ── addTag ────────────────────────────────────────────────────────────────────

async function addTag(leadId, tag, tenantId) {
    const { data: lead, error: fetchErr } = await supabase
        .from('leads').select('tags').eq('id', leadId).eq('tenant_id', tenantId).single();
    if (fetchErr || !lead) throw new Error('Lead no encontrado');

    const existing = Array.isArray(lead.tags) ? lead.tags : [];
    if (existing.includes(tag)) return; // already has tag

    const { error } = await supabase
        .from('leads')
        .update({ tags: [...existing, tag], updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('tenant_id', tenantId);

    if (error) throw new Error(safeError(error));
}

// ── removeTag ─────────────────────────────────────────────────────────────────

async function removeTag(leadId, tag, tenantId) {
    const { data: lead, error: fetchErr } = await supabase
        .from('leads').select('tags').eq('id', leadId).eq('tenant_id', tenantId).single();
    if (fetchErr || !lead) throw new Error('Lead no encontrado');

    const existing = Array.isArray(lead.tags) ? lead.tags : [];
    if (!existing.includes(tag)) return; // already doesn't have tag

    const { error } = await supabase
        .from('leads')
        .update({ tags: existing.filter(t => t !== tag), updated_at: new Date().toISOString() })
        .eq('id', leadId)
        .eq('tenant_id', tenantId);

    if (error) throw new Error(safeError(error));
}

// ── setLeadAccessibilityFlag ────────────────────────────────────────────────────
// Usado por el tilde de "necesita accesibilidad" en el CRM de consultorios
// médicos: el consultorio marca manualmente a un paciente que necesita el
// modo accesible de ALEX IO (texto siempre, nunca notas de voz), sin
// depender de que el propio paciente escriba una frase como "soy sordo" y
// sin preguntarle a cada persona que le escribe al bot.
async function setLeadAccessibilityFlag(leadId, tenantId, enabled) {
    const { data: lead, error: fetchErr } = await supabase
        .from('leads').select('remote_jid').eq('id', leadId).eq('tenant_id', tenantId).single();
    if (fetchErr || !lead) throw new Error('Lead no encontrado');
    if (!lead.remote_jid) throw new Error('El lead no tiene remote_jid asociado');

    const inclusiveService = require('./inclusiveProfileService');
    // 16 julio 2026: antes activaba 'deaf_or_hard_of_hearing' (solo
    // bloquea audio, nada más). A pedido del dueño, el tilde ahora es
    // genérico -- activa el modo accesible completo (senior_dual:
    // mensajes cortos, alto contraste, botones sí/no) sin que el
    // consultorio tenga que diagnosticar la causa específica.
    await inclusiveService.setManualProfile(
        lead.remote_jid,
        tenantId,
        enabled ? 'senior_dual' : 'standard'
    );
}

// ── setFollowupOptOut ────────────────────────────────────────────────────────
// "🔕 Silenciar Lead" en el CRM: apaga los seguimientos automáticos para ESE
// lead puntual (ej. ya compró y no necesita más reactivación), sin afectar
// al resto de sus leads ni al agente en general. Chequeado de verdad en
// followUpAgentService.js -> sendFollowUp() (el único punto por el que pasan
// las 10 funciones de seguimiento para mandar un mensaje), no acá.
async function setFollowupOptOut(leadId, tenantId, optedOut) {
    const { data, error } = await supabase
        .from('leads')
        .update({ followup_opt_out: !!optedOut })
        .eq('id', leadId)
        .eq('tenant_id', tenantId)
        .select('id, followup_opt_out')
        .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Lead no encontrado');
    return data;
}

// ── assignLead ────────────────────────────────────────────────────────────────

async function assignLead(leadId, userId, tenantId) {
    // La columna assigned_to no existe en la BD actualmente, no se asigna.
    return Promise.resolve();
}

// ── getPipelineSummary ────────────────────────────────────────────────────────

async function getPipelineSummary(tenantId) {
    const { data, error } = await supabase
        .from('leads')
        .select('stage, temperature, score')
        .eq('tenant_id', tenantId);

    if (error) throw new Error(safeError(error));

    const summary = {};
    for (const stage of VALID_STAGES) {
        const stageLeads = (data || []).filter(l => l.stage === stage);
        summary[stage] = {
            count: stageLeads.length,
            avgScore: stageLeads.length
                ? Math.round(stageLeads.reduce((s, l) => s + (l.score || 0), 0) / stageLeads.length)
                : 0
        };
    }

    return summary;
}

module.exports = { getLeads, getLeadDetail, upsertLeadPro, moveStage, addNote, addTag, removeTag, setLeadAccessibilityFlag, reviewDetectedAccessibility, setFollowupOptOut, assignLead, getPipelineSummary };
