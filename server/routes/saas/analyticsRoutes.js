// Usage + analytics routes for a bot instance, extracted from
// whatsappSaas.js (refactor: task #35, no behavior change — pure
// cut/paste/rewire). Mounted under /api/saas by whatsappSaas.js's composed
// router, same relative paths as before.
const express = require('express');
const router = express.Router();

const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { verifyInstanceOwnership } = require('../../services/whatsapp/instanceOwnership');
const { classifyInboundIntent } = require('../../services/intentClassifier');

const usageTable = 'tenant_usage_metrics';

router.get('/usage', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId || !isSupabaseEnabled) {
            return res.json({ success: true, usage: { messages_sent: 0, plan_limit: 100, tokens_consumed: 0 } });
        }

        const { data, error } = await supabase.from(usageTable).select('*').eq('tenant_id', tenantId).single();
        if (error && error.code !== 'PGRST116') throw error; // Allow completely missing rows

        return res.json({
            success: true,
            usage: data || { messages_sent: 0, plan_limit: req.tenant.plan === 'ENTERPRISE' ? 10000 : (req.tenant.plan === 'PRO' ? 3000 : 500), tokens_consumed: 0 }
        });
    } catch (error) {
        console.error('❌ Error getting usage:', error.message);
        return res.status(500).json({ error: 'No se pudo obtener el uso de tokens.' });
    }
});

router.get('/analytics/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    if (!isSupabaseEnabled) return res.json({ volume: [], intent: { ventas: 0, soporte: 0, otros: 0 } });

    // 18 julio 2026: sin ningún chequeo de pertenencia -- cualquier tenant
    // autenticado podía leer el volumen/intención/canales de otro bot con
    // solo adivinar su instanceId. Mismo patrón de fix que knowledge/status.
    const tenantId = req.tenant?.id;
    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    try {
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const { data: messages } = await supabase
            .from('messages')
            .select('direction, content, created_at')
            .eq('instance_id', instanceId)
            .gte('created_at', sevenDaysAgo.toISOString());

        if (!messages) return res.json({ volume: [], intent: { ventas: 0, soporte: 0, otros: 0 } });

        // Calculate daily volume
        const volumeMap = {};
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            volumeMap[d.toISOString().split('T')[0]] = 0;
        }

        const intent = { ventas: 0, soporte: 0, otros: 0 };
        const channels = { whatsapp: 0, messenger: 0, instagram: 0, web: 0, tiktok: 0, otros: 0 };

        messages.forEach(msg => {
            const dateKey = msg.created_at.split('T')[0];
            if (volumeMap[dateKey] !== undefined) {
                volumeMap[dateKey]++;
            }

            // High-fidelity channel detection for Enterprise visibility
            let channel = 'whatsapp';
            const cText = msg.content || '';
            if (cText.match(/\[messenger\]/i)) channel = 'messenger';
            else if (cText.match(/\[instagram\]/i)) channel = 'instagram';
            else if (cText.match(/\[web\]/i)) channel = 'web';
            else if (cText.match(/\[tiktok\]/i)) channel = 'tiktok';
            else if (cText.match(/\[discord\]/i)) channel = 'discord';
            else if (cText.match(/\[manychat\]/i)) channel = 'manychat';

            channels[channel] = (channels[channel] || 0) + 1;

            if (msg.direction === 'INBOUND') {
                const detectedIntent = classifyInboundIntent(msg.content || '');
                intent[detectedIntent] = (intent[detectedIntent] || 0) + 1;
            }
        });

        const volume = Object.keys(volumeMap).map(date => ({ date, count: volumeMap[date] }));

        res.json({ success: true, volume, intent, channels });
    } catch (err) {
        console.error('❌ Error fetching analytics:', err.message);
        res.status(500).json({ error: 'Error interno obteniendo analíticas' });
    }
});

module.exports = router;
