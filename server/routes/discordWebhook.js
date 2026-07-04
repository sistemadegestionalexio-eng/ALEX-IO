/**
 * server/routes/discordWebhook.js
 *
 * Discord Interactions Webhook Handler.
 * Handles:
 * - PING verification (type 1) — required by Discord
 * - Slash command interactions (type 2) — routed to ALEX IO brain
 * - Message component interactions (type 3) — routed to ALEX IO brain
 *
 * Uses Ed25519 signature verification via discord-interactions.
 */

const express = require('express');
const router = express.Router();
const { verifyKey } = require('discord-interactions');

// Discord sends raw body for signature verification
router.post('/', express.raw({ type: 'application/json' }), async (req, res) => {
    const signature = req.headers['x-signature-ed25519'];
    const timestamp = req.headers['x-signature-timestamp'];
    const publicKey = process.env.DISCORD_PUBLIC_KEY;

    // Fail-closed: if public key is configured, signature is mandatory
    if (publicKey) {
        if (!signature || !timestamp) {
            console.warn('[Discord] Firma ausente — rechazando request');
            return res.status(401).send('Bad request signature');
        }

        const isValid = verifyKey(req.body, signature, timestamp, publicKey);
        if (!isValid) {
            console.warn('[Discord] Firma inválida — rechazando');
            return res.status(401).send('Bad request signature');
        }
    }

    let body;
    try {
        body = JSON.parse(req.body.toString());
    } catch (e) {
        console.error('[Discord] Error parseando body:', e.message);
        return res.status(400).send('Invalid JSON');
    }

    // PING — Discord verifica el endpoint al configurarlo
    if (body.type === 1) {
        console.log('[Discord] PING recibido — respondiendo PONG');
        return res.json({ type: 1 });
    }

    // APPLICATION_COMMAND (2) or MESSAGE_COMPONENT (3)
    if (body.type === 2 || body.type === 3) {
        const text = body.data?.options?.[0]?.value
            || body.data?.name
            || 'hola';
        const userId = body.member?.user?.id || body.user?.id;
        const botId = req.query.botId;

        try {
            const { generateResponse } = require('../services/alexBrain');
            const reply = await generateResponse({
                botId,
                message: text,
                userId,
                platform: 'discord',
            });

            return res.json({
                type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
                data: { content: reply || 'No tengo una respuesta en este momento.' }
            });
        } catch (e) {
            console.error('[Discord] Error generando respuesta:', e.message);
            return res.json({
                type: 4,
                data: { content: 'Lo siento, ocurrió un error procesando tu mensaje.' }
            });
        }
    }

    // Fallback for unknown interaction types
    res.json({ type: 1 });
});

module.exports = router;
