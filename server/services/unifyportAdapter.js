/**
 * unifyportAdapter.js — adaptador de canal vía UnifyPort.
 *
 * Entra por el mismo patrón que los demás: `adapterFactory.getAdapter()` lo
 * devuelve por `config.provider === 'unifyport'` y `messageRouter` le llama
 * `sendMessage(to, text)`.
 *
 * TikTok por UnifyPort soporta texto, imagen y video. NO soporta audio,
 * documento ni archivo (matriz de provider-message-support). En vez de
 * ignorarlos en silencio, `sendDocument`/`sendVoiceNote` avisan con un error
 * claro: un PDF que desaparece sin log es peor que uno que falla.
 */

const { MessageAdapter } = require('./messageAdapter');
const unifyport = require('./unifyportAPI');

class UnifyportAdapter extends MessageAdapter {
    constructor(instanceId, config, hooks = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.hooks = hooks;
        this.provider = 'unifyport';
        this.accountId = config?.credentials?.unifyportAccountId || null;
    }

    async sendMessage(to, text, options = {}) {
        if (!to) throw new Error('[UnifyportAdapter] Falta destinatario');
        if (!this.accountId) {
            throw new Error(`[UnifyportAdapter] Instancia ${this.instanceId} sin unifyportAccountId`);
        }
        if (options.mediaUrl && options.mediaType === 'video') {
            // Soporta video, pero la forma del cuerpo con media no está
            // confirmada contra la API real: se manda el link como texto.
            return unifyport.enviarMensaje({
                accountId: this.accountId,
                to,
                text: `${text || ''} ${options.mediaUrl}`.trim(),
            });
        }
        return unifyport.enviarMensaje({ accountId: this.accountId, to, text });
    }

    async sendDocument() {
        throw new Error('[UnifyportAdapter] TikTok vía UnifyPort no soporta documentos');
    }

    async sendVoiceNote() {
        throw new Error('[UnifyportAdapter] TikTok vía UnifyPort no soporta audio');
    }

    async checkHealth() {
        if (!this.accountId) return { ok: false, motivo: 'sin_account_id' };
        try {
            const datos = await unifyport.estadoCuenta(this.accountId);
            const cuenta = datos?.data || datos;
            return {
                ok: cuenta?.status === 'active' && cuenta?.runtime_status === 'running',
                status: cuenta?.status,
                runtime_status: cuenta?.runtime_status,
            };
        } catch (err) {
            return { ok: false, motivo: err.message };
        }
    }
}

module.exports = { UnifyportAdapter };
