const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { supabaseAdmin } = require('../services/supabaseClient');
const { processMessage } = require('../services/alexBrain');
const { checkMessageLimit } = require('../middleware/messageLimit');

const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN;
const META_APP_SECRET = process.env.META_APP_SECRET;

// Verification endpoint for Meta
router.get('/', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === META_VERIFY_TOKEN) {
        console.log('✅ Meta Webhook verified');
        res.status(200).send(challenge);
    } else {
        res.sendStatus(403);
    }
});

// Incoming messages endpoint
router.post('/', (req, res) => {
    const signature = req.headers['x-hub-signature-256'];
    if (!signature || !req.rawBody) {
        console.warn('⚠️ Meta Webhook ignorado: sin firma o sin rawBody');
        return res.sendStatus(401);
    }

    const expectedSignature = 'sha256=' + crypto.createHmac('sha256', META_APP_SECRET)
        .update(req.rawBody)
        .digest('hex');

    // SECURITY FIX: Use timing-safe comparison to prevent timing attacks
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        console.error('❌ Meta Webhook: Firma inválida');
        return res.sendStatus(401);
    }

    res.status(200).send('EVENT_RECEIVED');

    const body = req.body;
    if (body.object === 'whatsapp_business_account' || body.object === 'instagram') {
        processMetaEvent(body).catch(err => {
            console.error('❌ Error processing Meta Event:', err);
        });
    }
});

async function processMetaEvent(body) {
    if (!body.entry) return;

    for (const entry of body.entry) {
        for (const change of entry.changes) {
            const field = change.field;
            const value = change.value;

            if (field === 'messages') {
                await handleWhatsAppMessage(value);
            }
        }

        if (body.object === 'instagram' && entry.messaging) {
            for (const messagingEvent of entry.messaging) {
                await handleInstagramMessage(messagingEvent, entry.id);
            }
        }
    }
}

async function handleWhatsAppMessage(value) {
    if (!value.messages || value.messages.length === 0) return;

    const metadata = value.metadata;
    const phoneNumberId = metadata.phone_number_id;
    const message = value.messages[0];

    const { data: account } = await supabaseAdmin.from('meta_accounts')
        .select('tenant_id')
        .eq('phone_number_id', phoneNumberId)
        .eq('status', 'active')
        .single();

    if (!account) return;

    const from = message.from;
    const text = message.type === 'text' ? message.text.body : '';
    if (!text) return;

    try {
        const limitCheck = await checkMessageLimit(account.tenant_id, 'whatsapp_meta');
        if (!limitCheck.allowed) {
            console.log(`[Meta-WA] 🚫 Tenant ${account.tenant_id} over message limit. Blocked.`);
            return;
        }

        await processMessage({
            tenantId: account.tenant_id,
            from: from,
            messageText: text,
            platform: 'whatsapp_meta',
            rawEvent: message
        });
    } catch (err) {
        console.error('Error passing WA message to brain:', err);
    }
}

async function handleInstagramMessage(event, accountId) {
    if (!event.message || !event.message.text) return;

    const senderId = event.sender.id;
    const text = event.message.text;

    if (senderId === accountId) return;

    const { data: account } = await supabaseAdmin.from('meta_accounts')
        .select('tenant_id')
        .eq('instagram_account_id', accountId)
        .eq('status', 'active')
        .single();

    if (!account) return;

    try {
        const limitCheck = await checkMessageLimit(account.tenant_id, 'instagram');
        if (!limitCheck.allowed) {
            console.log(`[Meta-IG] 🚫 Tenant ${account.tenant_id} over message limit. Blocked.`);
            return;
        }

        await processMessage({
            tenantId: account.tenant_id,
            from: senderId,
            messageText: text,
            platform: 'instagram',
            rawEvent: event
        });
    } catch (err) {
        console.error('Error passing IG message to brain:', err);
    }
}

module.exports = router;
