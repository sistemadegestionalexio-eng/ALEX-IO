/**
 * livechat.js — LiveChat API Routes para ALEX IO v5
 *
 * FIXES v2:
 * - Conectado a alexBrain real (antes usaba languageEngine inexistente)
 * - /conversations con paginación y límite (evita traer 50k filas)
 * - authenticateTenant ya aplicado en index.js (app.use level)
 * - Error handler no expone stack en producción
 */

const express = require('express');
const router  = express.Router();
const { supabase } = require('../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => isProd ? fallback : (e.message || fallback);

// Lazy-load alexBrain to avoid circular dependency issues
function getBrain() {
    try { return require('../services/alexBrain'); } catch(e) {
        console.error('[LiveChat] alexBrain not available:', e.message);
        return null;
    }
}

// ── POST /api/livechat/message ────────────────────────────────────────────────
router.post('/message', async (req, res) => {
    const tenantId  = req.tenant?.id;
    const { text, senderId, history = [], instanceId } = req.body;

    if (!text || !text.trim()) {
        return res.status(400).json({ error: 'El campo text es requerido' });
    }

    const userId = senderId || `web_${tenantId}_anon`;

    try {
        const brain = getBrain();
        if (!brain) {
            return res.status(503).json({ error: 'Motor de IA no disponible temporalmente' });
        }

        // Build config for alexBrain
        const botConfig = {
            tenantId,
            instanceId: instanceId || `webchat_${tenantId}`,
            platform:   'webchat',
            history:    history.slice(-10) // last 10 turns max
        };

        // Call alexBrain
        const result = await brain.generateResponse({
            userMessage: text,
            tenantId,
            instanceId:  botConfig.instanceId,
            history:     botConfig.history,
            platform:    'webchat'
        });

        const reply = result?.reply || result?.response || result?.text || 'Lo siento, no pude procesar tu mensaje.';

        // Save message to DB
        await supabase.from('messages').insert({
            tenant_id:  tenantId,
            instance_id: botConfig.instanceId,
            remote_jid:  userId,
            direction:   'inbound',
            content:     text,
            message_type: 'text',
            platform:    'webchat'
        }).catch(e => console.warn('[LiveChat] DB insert error:', e.message));

        // Save bot reply to DB
        await supabase.from('messages').insert({
            tenant_id:   tenantId,
            instance_id: botConfig.instanceId,
            remote_jid:  userId,
            direction:   'outbound',
            content:     reply,
            message_type: 'text',
            platform:    'webchat'
        }).catch(e => console.warn('[LiveChat] DB insert error:', e.message));

        res.json({
            reply,
            audioUrl:  result?.audioUrl  || null,
            translated: result?.translated || null,
            senderId:   userId
        });

    } catch (e) {
        console.error('[LiveChat] Processing failed:', e.message);
        res.status(500).json({ error: safeMsg(e) });
    }
});

// ── GET /api/livechat/conversations ──────────────────────────────────────────
router.get('/conversations', async (req, res) => {
    const tenantId = req.tenant?.id;
    const limit    = Math.min(parseInt(req.query.limit)  || 50, 200);
    const offset   = parseInt(req.query.offset) || 0;
    const search   = req.query.search;

    try {
        let query = supabase
            .from('messages')
            .select('id, remote_jid, direction, content, message_type, platform, created_at', { count: 'exact' })
            .eq('tenant_id', tenantId)
            .eq('platform', 'webchat')
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (search) {
            query = query.ilike('content', `%${search}%`);
        }

        const { data, error, count } = await query;
        if (error) throw error;

        res.json({ conversations: data || [], total: count || 0, limit, offset });
    } catch (e) {
        console.error('[LiveChat] Fetch conversations failed:', e.message);
        res.status(500).json({ error: safeMsg(e) });
    }
});

// ── GET /api/livechat/history/:senderId ───────────────────────────────────────
router.get('/history/:senderId', async (req, res) => {
    const tenantId = req.tenant?.id;
    const { senderId } = req.params;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);

    try {
        const { data, error } = await supabase
            .from('messages')
            .select('id, direction, content, message_type, created_at')
            .eq('tenant_id', tenantId)
            .eq('remote_jid', senderId)
            .eq('platform', 'webchat')
            .order('created_at', { ascending: true })
            .limit(limit);

        if (error) throw error;
        res.json({ history: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

module.exports = router;
