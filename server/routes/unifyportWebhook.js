/**
 * unifyportWebhook.js — eventos entrantes de UnifyPort (TikTok y otros).
 *
 * Seguridad (mismo estándar que MT1):
 *  - Firma HMAC-SHA256 de `X-Device-Signature` sobre `X-Device-Timestamp + "." +
 *    rawBody`, con el `UNIFYPORT_SIGNING_SECRET` del endpoint.
 *  - Ventana anti-replay de 5 minutos.
 *  - Comparación en tiempo constante y rechazo de firmas mal formadas.
 *  - Fail-closed: sin secreto configurado NO se procesa nada (503).
 *
 * Orden de procesamiento (como recomienda la doc): verificar firma → deduplicar
 * por id de evento → responder 200 → rutear. UnifyPort no garantiza replay, así
 * que el 200 se da sólo después de aceptar el evento.
 *
 * La resolución `account_id` → instancia sale de la tabla `unifyport_accounts`
 * o, para pilotos, de `UNIFYPORT_INSTANCE_MAP` (JSON account_id → instance_id).
 */

const express = require('express');
const router = express.Router();

const unifyport = require('../services/unifyportAPI');
const messageRouterModule = require('../services/messageRouter');
const { supabaseAdmin, supabase, isSupabaseEnabled } = require('../services/supabaseClient');
const { logError, logInfo } = require('../utils/logger');

// Deduplicación en memoria: UnifyPort reintenta y no garantiza replay. Se
// guarda el id del evento un rato; la fuente de verdad es la base del cliente.
const VISTOS = new Map();
const MAX_VISTOS = 2000;

function yaVisto(id) {
    if (!id) return false;
    if (VISTOS.has(id)) return true;
    VISTOS.set(id, Date.now());
    if (VISTOS.size > MAX_VISTOS) {
        const primera = VISTOS.keys().next().value;
        VISTOS.delete(primera);
    }
    return false;
}

async function resolverInstancia(accountId) {
    if (!accountId) return null;

    const mapa = process.env.UNIFYPORT_INSTANCE_MAP;
    if (mapa) {
        try {
            const m = JSON.parse(mapa);
            if (m && m[accountId]) return m[accountId];
        } catch (_) { /* mapa inválido: se sigue con la base */ }
    }

    if (isSupabaseEnabled && (supabaseAdmin || supabase)) {
        try {
            const { data } = await (supabaseAdmin || supabase)
                .from('unifyport_accounts')
                .select('instance_id')
                .eq('account_id', accountId)
                .maybeSingle();
            if (data && data.instance_id) return data.instance_id;
        } catch (_) { /* tabla ausente en pilotos: se ignora */ }
    }
    return null;
}

/**
 * Actualización de estado de la cuenta. Va por un objeto inyectable para que
 * los tests puedan espiarlo sin base.
 */
const repo = {
    async actualizarEstado(accountId, campos) {
        if (!isSupabaseEnabled || !(supabaseAdmin || supabase)) return false;
        try {
            const { error } = await (supabaseAdmin || supabase)
                .from('unifyport_accounts')
                .update({ ...campos, actualizado_at: new Date().toISOString() })
                .eq('account_id', accountId);
            return !error;
        } catch (_) {
            return false;
        }
    },
};

function mensajeEntrante(evento) {
    const data = evento?.data || {};
    const mensaje = data.message || {};
    const sender = data.sender || {};
    const conversacion = data.conversation || {};
    if (evento?.type !== 'message.received') return null;
    if (mensaje.direction !== 'inbound') return null;
    if (!mensaje.text && !mensaje.id) return null;
    return {
        senderId: sender.id || conversacion.id,
        text: mensaje.text || '',
        messageId: mensaje.id,
        conversationId: conversacion.id,
    };
}

router.post('/', async (req, res) => {
    const secreto = process.env.UNIFYPORT_SIGNING_SECRET;
    if (!secreto) {
        logError('[UnifyPort Webhook] Sin UNIFYPORT_SIGNING_SECRET: se rechaza todo');
        return res.status(503).json({ error: 'webhook_not_configured' });
    }

    const verificacion = unifyport.verificarFirmaWebhook({
        rawBody: req.rawBody,
        timestamp: req.get('X-Device-Timestamp'),
        signature: req.get('X-Device-Signature'),
        secret: secreto,
    });
    if (!verificacion.ok) {
        logError(`[UnifyPort Webhook] Firma rechazada: ${verificacion.motivo}`);
        return res.status(401).json({ error: 'invalid_signature', motivo: verificacion.motivo });
    }

    let evento;
    try {
        const crudo = Buffer.isBuffer(req.rawBody) ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
        evento = JSON.parse(crudo);
    } catch (err) {
        return res.status(400).json({ error: 'invalid_json' });
    }

    if (yaVisto(evento.id)) {
        logInfo(`[UnifyPort Webhook] Evento duplicado ${evento.id}: se ignora`);
        return res.status(200).json({ ok: true, duplicate: true });
    }

    // Eventos de ciclo de vida de la cuenta: cuando la sesión se cae, esto es
    // lo ÚNICO que avisa. Sin manejarlos, el cliente queda sin bot y nadie se
    // entera (UnifyPort emite account.auth.failed y account.status.updated).
    if (evento.type === 'account.auth.failed') {
        await repo.actualizarEstado(evento.account_id, {
            status: 'auth_failed',
            requiere_reauth: true,
        });
        logError(`[UnifyPort Webhook] Sesión caída en ${evento.account_id}: requiere re-autorización`);
        return res.status(200).json({ ok: true, requiere_reauth: true });
    }

    if (evento.type === 'account.status.updated') {
        const est = evento.data?.account || evento.data || {};
        await repo.actualizarEstado(evento.account_id, {
            status: est.status || 'desconocido',
            runtime_status: est.runtime_status || null,
        });
        logInfo(`[UnifyPort Webhook] Estado de ${evento.account_id}: ${est.status || '?'} / ${est.runtime_status || '?'}`);
        return res.status(200).json({ ok: true, estado_actualizado: true });
    }

    const entrante = mensajeEntrante(evento);
    if (!entrante) {
        return res.status(200).json({ ok: true, ignored: true });
    }

    const instanceId = await resolverInstancia(evento.account_id);
    if (!instanceId) {
        logError(`[UnifyPort Webhook] account_id desconocido: ${evento.account_id}`);
        return res.status(200).json({ ok: true, unknown_account: true });
    }

    const estandar = messageRouterModule.createStandardizedMessage(
        'unifyport',
        entrante.senderId,
        entrante.text,
        {
            instanceId,
            provider: evento.provider || 'tiktok',
            accountId: evento.account_id,
            conversationId: entrante.conversationId,
            messageId: entrante.messageId,
            eventId: evento.id,
            channel: 'unifyport',
        },
    );

    const procesar = async () => {
        try {
            await messageRouterModule.handleIncomingMessage(estandar);
        } catch (err) {
            logError(`[UnifyPort Webhook] Error procesando ${evento.id}: ${err.message}`);
        }
    };

    // En producción se responde primero y se procesa después (UnifyPort no
    // garantiza replay y un timeout del webhook pierde el evento). En tests se
    // espera, para poder afirmar sobre el procesamiento.
    if (process.env.UNIFYPORT_WEBHOOK_SYNC === '1') {
        await procesar();
    } else {
        res.status(200).json({ ok: true });
        setImmediate(procesar);
        return;
    }
    return res.status(200).json({ ok: true });
});

module.exports = router;
module.exports.resolverInstancia = resolverInstancia;
module.exports.mensajeEntrante = mensajeEntrante;
module.exports.VISTOS = VISTOS;
module.exports.repo = repo;
