const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const { authenticateTenant } = require('../middleware/auth');
const { supabaseAdmin } = require('../services/supabaseClient');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { encrypt } = require('../utils/encryptionHelper');
const { isChannelAllowedForPlan } = require('../utils/planChannelGate');

const metaCallbackLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { error: 'Demasiados intentos. Intentá de nuevo en unos minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
});

const META_APP_ID = process.env.META_APP_ID;
const META_APP_SECRET = process.env.META_APP_SECRET;
const META_REDIRECT_URI = process.env.META_REDIRECT_URI;
const META_TOKEN_SECRET = (process.env.META_TOKEN_SECRET || '').trim();

const ensureMetaOAuthConfigured = (res) => {
    const missing = [];
    if (!META_APP_ID) missing.push('META_APP_ID');
    if (!META_APP_SECRET) missing.push('META_APP_SECRET');
    if (!META_REDIRECT_URI) missing.push('META_REDIRECT_URI');
    if (!META_TOKEN_SECRET) missing.push('META_TOKEN_SECRET');

    if (missing.length === 0) return true;

    console.error(`[Meta OAuth] Missing required env vars: ${missing.join(', ')}`);
    res.status(503).json({
        error: 'Meta OAuth is not configured',
        missing
    });
    return false;
};

// Helper to encrypt tokens -> Movido a encryptionHelper.js

// 19 julio 2026: `POST /deauthorize` parseaba `signed_request` pero NUNCA
// verificaba la firma contra META_APP_SECRET antes de confiar en
// `user_id` -- cualquiera podía forjar
// `signed_request = "x." + base64url({user_id: "<victima>"})` y revocar la
// integración de Meta de cualquier tenant, sin autenticación de ningún
// tipo. Implementación del formato real de Facebook (`{firma}.{payload}`,
// ambos en base64 URL-safe sin padding, HMAC-SHA256 sobre el payload
// TODAVÍA codificado, comparado byte a byte contra la firma decodificada
// -- mismo algoritmo que la referencia oficial `parse_signed_request` de
// Meta, no un esquema inventado).
function base64UrlDecode(str) {
    let padded = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (padded.length % 4) padded += '=';
    return Buffer.from(padded, 'base64');
}

function verifyMetaSignedRequest(signedRequest, appSecret) {
    if (!signedRequest || typeof signedRequest !== 'string') return null;
    const parts = signedRequest.split('.');
    if (parts.length !== 2) return null;
    const [encodedSig, payload] = parts;
    if (!encodedSig || !payload) return null;

    let data;
    try {
        data = JSON.parse(base64UrlDecode(payload).toString('utf8'));
    } catch {
        return null;
    }

    if (!data.algorithm || String(data.algorithm).toUpperCase() !== 'HMAC-SHA256') return null;

    const providedSig = base64UrlDecode(encodedSig);
    const expectedSig = crypto.createHmac('sha256', appSecret).update(payload).digest();

    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
        return null;
    }

    return data;
}

// 1. Generate Auth URL
router.get('/url', authenticateTenant, (req, res) => {
    if (!ensureMetaOAuthConfigured(res)) return;

    if (!isChannelAllowedForPlan('meta', req.tenant.plan)) {
        return res.status(403).json({
            error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
            code: 'INSUFFICIENT_PLAN'
        });
    }

    try {
        const tenantId = req.tenant.id;
        // Firmamos el tenantId como state para prevenir CSRF
        const state = jwt.sign({ tenantId }, META_TOKEN_SECRET, { expiresIn: '15m' });
        
        const scopes = [
            'whatsapp_business_management',
            'whatsapp_business_messaging',
            'pages_show_list',
            'instagram_basic',
            'instagram_manage_messages',
            'business_management'
        ].join(',');

        const url = `https://www.facebook.com/v18.0/dialog/oauth?client_id=${META_APP_ID}&redirect_uri=${encodeURIComponent(META_REDIRECT_URI)}&state=${state}&scope=${scopes}&response_type=code`;
        
        res.json({ url });
    } catch (err) {
        console.error('Meta Auth URL error:', err);
        res.status(500).json({ error: 'Failed to generate auth url' });
    }
});

// 2. OAuth Callback
router.get('/callback', metaCallbackLimiter, async (req, res) => {
    const { code, state, error } = req.query;

    if (error) {
        return res.redirect(`${process.env.FRONTEND_URL}/dashboard/enterprise?error=meta_auth_failed`);
    }

    if (!ensureMetaOAuthConfigured(res)) return;

    try {
        // Verify state
        const decoded = jwt.verify(state, META_TOKEN_SECRET, { algorithms: ['HS256'] });
        const tenantId = decoded.tenantId;

        // Exchange code for short-lived token
        const tokenRes = await axios.get(`https://graph.facebook.com/v18.0/oauth/access_token?client_id=${META_APP_ID}&redirect_uri=${encodeURIComponent(META_REDIRECT_URI)}&client_secret=${META_APP_SECRET}&code=${code}`);
        const shortLivedToken = tokenRes.data.access_token;

        // Exchange for long-lived token (60 days)
        const longTokenRes = await axios.get(`https://graph.facebook.com/v18.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${META_APP_ID}&client_secret=${META_APP_SECRET}&fb_exchange_token=${shortLivedToken}`);
        const longLivedToken = longTokenRes.data.access_token;
        const expiresIn = longTokenRes.data.expires_in || (60 * 24 * 60 * 60); // Default to 60 days if missing

        // Get User ID (to know whose account it is)
        const meRes = await axios.get(`https://graph.facebook.com/v18.0/me?access_token=${longLivedToken}`);
        const fbUserId = meRes.data.id;

        // Get Pages to find WABA and Instagram info
        const pagesRes = await axios.get(`https://graph.facebook.com/v18.0/me/accounts?access_token=${longLivedToken}`);
        const pages = pagesRes.data.data;

        // We will store the token for now. The user will select the specific Phone/IG account in step 3.
        const encryptedToken = encrypt(longLivedToken);
        const expirationDate = new Date(Date.now() + expiresIn * 1000).toISOString();

        // 10 dic 2026 (A18): antes no chequeaba el error -- si este insert
        // fallaba, el usuario igual era redirigido con meta_connected=true
        // creyendo que quedó conectado cuando en realidad no hay fila en
        // meta_accounts.
        const { error: metaInsertErr } = await supabaseAdmin.from('meta_accounts').insert({
            tenant_id: tenantId,
            account_type: 'facebook_user',
            fb_user_id: fbUserId,
            access_token: encryptedToken,
            token_expires_at: expirationDate,
            status: 'active'
        });
        if (metaInsertErr) throw metaInsertErr;

        // Redirect back to frontend
        res.redirect(`${process.env.FRONTEND_URL}/dashboard/enterprise?meta_connected=true`);
    } catch (err) {
        console.error('Meta Callback error:', err?.response?.data || err);
        res.redirect(`${process.env.FRONTEND_URL}/dashboard/enterprise?error=meta_exchange_failed`);
    }
});

// 3. Disconnect
router.delete('/disconnect', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;

        // 10 dic 2026 (A18): antes no chequeaba ninguno de los 2 errores --
        // un tenant podía recibir success:true y creer que cortó el acceso
        // a Meta cuando en realidad sigue activo (riesgo de seguridad/
        // consentimiento, no solo de UX).
        const { error: revokeErr } = await supabaseAdmin.from('meta_accounts').update({ status: 'revoked' }).eq('tenant_id', tenantId);
        if (revokeErr) throw revokeErr;
        const { error: tenantErr } = await supabaseAdmin.from('tenants').update({ meta_connected: false, instagram_connected: false }).eq('tenant_id', tenantId);
        if (tenantErr) throw tenantErr;

        res.json({ success: true });
    } catch (err) {
        console.error('Meta Disconnect error:', err);
        res.status(500).json({ error: 'Failed to disconnect Meta' });
    }
});

// POST /api/meta/auth/deauthorize
// Meta llama esto automáticamente cuando un usuario revoca el acceso
router.post('/deauthorize', async (req, res) => {
    const { signed_request } = req.body;

    if (!signed_request) return res.status(400).json({ error: 'Missing signed_request' });

    if (!META_APP_SECRET) {
        console.error('[Meta] META_APP_SECRET no configurado -- no se puede verificar /deauthorize, rechazando');
        return res.status(503).json({ error: 'Meta deauthorize verification not configured' });
    }

    const data = verifyMetaSignedRequest(signed_request, META_APP_SECRET);
    if (!data || !data.user_id) {
        console.error('[Meta] signed_request inválido o con firma que no verifica en /deauthorize -- rechazado');
        return res.status(400).json({ error: 'Invalid signed_request' });
    }

    try {
        const metaUserId = data.user_id;

        // Marcar todas las cuentas de Meta de ese usuario como revocadas
        await supabaseAdmin.from('meta_accounts')
            .update({ status: 'revoked' })
            .eq('fb_user_id', metaUserId);

        console.log(`🔴 [Meta] Usuario ${metaUserId} revocó el acceso desde Facebook (firma verificada)`);

        res.json({ success: true });
    } catch (err) {
        console.error('[Meta] Error procesando deauthorize:', err.message);
        res.status(500).json({ error: 'Internal error' });
    }
});

module.exports = router;
