/**
 * server/routes/superadmin/botsRoutes.js
 *
 * 13 nov 2026 -- botón de autoservicio para el caso "esto volvió a pasar"
 * (ver el bug real resuelto hoy: una fila de whatsapp_sessions con
 * instance_id corrupto -- v5_97e9283d... reusando el patrón de ID del
 * canal de voz -- dejaba a Baileys trabado en "PREPARANDO QR..." para
 * siempre). En vez de repetir el proceso manual (borrar bot por bot desde
 * el dashboard, crear uno nuevo, volver a tipear el prompt), esta ruta
 * automatiza exactamente esos mismos pasos para TODOS los bots de canal
 * WhatsApp (Baileys) de un tenant: borra cada fila y la recrea con un
 * instance_id nuevo (v5_<uuid>), conservando nombre/prompt/voz/idioma.
 *
 * Deliberadamente NO toca bots de otros canales (Instagram, Meta Cloud,
 * voz Telnyx, etc.) -- esos no tienen la fragilidad de Baileys y
 * resetearlos perdería configuración real sin ningún beneficio.
 *
 * SuperAdmin-only a propósito (mismo criterio que engineApiKeysRoutes.js):
 * es una operación destructiva (borra y recrea sesiones reales de
 * WhatsApp -- el usuario tiene que volver a escanear el QR de cada una),
 * no se expone sin control a cualquier tenant logueado.
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { db, safeError, logAdminAction } = require('./_shared');

router.post('/tenants/:tenantId/bots/reset-all', async (req, res) => {
    const { tenantId } = req.params;
    if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });

    try {
        const { data: sessions, error: fetchErr } = await db
            .from('whatsapp_sessions')
            .select('instance_id, company_name, custom_prompt, voice, voice_enabled, target_language, provider')
            .eq('tenant_id', tenantId);

        if (fetchErr) throw fetchErr;

        // Solo canal WhatsApp/Baileys -- ver nota arriba.
        const baileysBots = (sessions || []).filter(s => !s.provider || s.provider === 'baileys');

        if (baileysBots.length === 0) {
            return res.json({ success: true, reset: [], message: 'No hay bots de WhatsApp (Baileys) para este tenant.' });
        }

        const results = [];
        for (const bot of baileysBots) {
            const oldId = bot.instance_id;
            const newId = 'v5_' + crypto.randomUUID();
            try {
                // 1. Borrar la fila vieja (mismo orden que DELETE /bots/:id --
                //    whatsapp_sessions primero, bot_configs/bots best-effort).
                const { error: delErr } = await db
                    .from('whatsapp_sessions')
                    .delete()
                    .eq('instance_id', oldId)
                    .eq('tenant_id', tenantId);
                if (delErr) throw delErr;

                try { await db.from('bot_configs').delete().eq('instance_id', oldId); } catch (e) { /* best-effort */ }
                try {
                    const { data: bridge } = await db.from('bot_configs').select('bot_id').eq('instance_id', oldId).maybeSingle();
                    if (bridge?.bot_id) await db.from('bots').delete().eq('id', bridge.bot_id).eq('tenant_id', tenantId);
                } catch (e) { /* best-effort, la fila bridge ya puede no existir */ }

                // 2. Recrear con instance_id limpio, mismo nombre/prompt/voz.
                const { error: insErr } = await db
                    .from('whatsapp_sessions')
                    .insert({
                        session_id: newId,
                        instance_id: newId,
                        key_type: 'metadata',
                        key_id: 'status',
                        value: '{}',
                        tenant_id: tenantId,
                        company_name: bot.company_name || 'Bot',
                        provider: 'baileys',
                        status: 'pending',
                        voice_enabled: bot.voice_enabled || false,
                        target_language: bot.target_language || 'es',
                        custom_prompt: bot.custom_prompt || null,
                        voice: bot.voice || 'onyx',
                        updated_at: new Date().toISOString()
                    });
                if (insErr) throw insErr;

                try {
                    await db.from('bot_configs').insert({
                        instance_id: newId,
                        tenant_id: tenantId,
                        name: bot.company_name || 'Bot',
                        custom_prompt: bot.custom_prompt || null,
                        voice_enabled: bot.voice_enabled || false,
                        voice_provider: bot.voice || 'onyx',
                        provider: 'baileys'
                    });
                } catch (e) { /* best-effort */ }

                results.push({ name: bot.company_name, oldInstanceId: oldId, newInstanceId: newId, status: 'reset' });
            } catch (botErr) {
                results.push({ name: bot.company_name, oldInstanceId: oldId, status: 'error', error: botErr.message });
            }
        }

        await logAdminAction(req, 'reset_all_whatsapp_bots', tenantId, { count: results.length, results });

        res.json({ success: true, reset: results });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
