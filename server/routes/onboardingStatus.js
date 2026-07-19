/**
 * onboardingStatus.js
 * Video de bienvenida post-login (18 julio 2026) -- se muestra una sola
 * vez, la primera vez que el tenant entra al dashboard real, explicando
 * cómo conectar WhatsApp vía Baileys. Autenticado (JWT), montado en
 * /api/saas/onboarding.
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../services/supabaseClient');

router.get('/status', async (req, res) => {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });
    if (!supabaseAdmin) return res.json({ videoSeen: true }); // fail-safe: no molestar si Supabase no está disponible

    try {
        const { data, error } = await supabaseAdmin
            .from('users')
            .select('onboarding_video_seen_at')
            .eq('id', tenantId)
            .maybeSingle();

        if (error) {
            console.warn('[Onboarding] Error leyendo el flag, se asume ya visto:', error.message);
            return res.json({ videoSeen: true });
        }

        res.json({ videoSeen: !!data?.onboarding_video_seen_at });
    } catch (err) {
        console.warn('[Onboarding] Error inesperado, se asume ya visto:', err.message);
        res.json({ videoSeen: true });
    }
});

router.post('/video-seen', async (req, res) => {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });
    if (!supabaseAdmin) return res.json({ success: true });

    try {
        const { error } = await supabaseAdmin
            .from('users')
            .update({ onboarding_video_seen_at: new Date().toISOString() })
            .eq('id', tenantId);

        if (error) {
            console.error('[Onboarding] No se pudo marcar el video como visto:', error.message);
            return res.status(500).json({ error: 'No se pudo guardar' });
        }
        res.json({ success: true });
    } catch (err) {
        console.error('[Onboarding] Error inesperado marcando el video como visto:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

module.exports = router;
