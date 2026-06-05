const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { supabaseAdmin } = require('../services/supabaseClient');
const { processMessage } = require('../services/alexBrain'); // Assume existing import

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
    // 1. Verify Signature (Requires rawBody)
    const signature = req.headers['x-hub-signature-256'];
    if (!signature || !req.rawBody) {
        console.warn('⚠️ Meta Webhook ignorado: sin firma o sin rawBody');
        return res.sendStatus(401);
    }

    const expectedSignature = 'sha256=' + crypto.createHmac('sha256', META_APP_SECRET)
        .update(req.rawBody)
        .digest('hex');

    if (signature !== expectedSignature) {
        console.error('❌ Meta Webhook: Firma inválida');
        return res.sendStatus(401);
    }

    // 2. Acknowledge receipt immediately (Meta requirement < 5s)
    res.status(200).send('EVENT_RECEIVED');

    // 3. Process async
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
                // WhatsApp Cloud API Message
                await handleWhatsAppMessage(value);
            } else if (field === 'messages' && body.object === 'instagram') {
                // Instagram Direct Message
                // Note: IG uses 'messaging' array inside entry instead of changes.value in some Graph API versions,
                // but we follow standard Graph API generic structure if configured via changes.
                // Assuming standard IG webhook format:
            }
        }

        // Standard Instagram format (usually body.entry[0].messaging)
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
    const contact = value.contacts && value.contacts[0] ? value.contacts[0] : null;

    // Resolve tenant
    const { data: account } = await supabaseAdmin.from('meta_accounts')
        .select('tenant_id')
        .eq('phone_number_id', phoneNumberId)
        .eq('status', 'active')
        .single();

    if (!account) return;

    const from = message.from; // Sender phone number
    const text = message.type === 'text' ? message.text.body : '';

    if (!text) return; // Ignore non-text for now or handle multimedia in brain

    // Route to brain
    // The brain should detect the connection type in getSessionByTenantId and use metaCloudAdapter
    try {
        await processMessage({
            tenantId: account.tenant_id,
            from: from,
            messageText: text,
            platform: 'whatsapp_meta', // custom flag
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

    // Ignore echoes
    if (senderId === accountId) return;

    // Resolve tenant
    const { data: account } = await supabaseAdmin.from('meta_accounts')
        .select('tenant_id')
        .eq('instagram_account_id', accountId)
        .eq('status', 'active')
        .single();

    if (!account) return;

    // Route to brain
    try {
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
