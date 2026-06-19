/**
 * webchatAPI.js — Conector WebChat para ALEX IO v5
 *
 * FIXES v2:
 * - sendMessage emite Socket.IO event real (antes era stub vacío)
 * - Soporte para broadcast a todos los sockets de un sender
 * - checkHealth() implementado
 */

const logger = require('../utils/logger');

// Socket.IO instance — injected at boot from server/index.js via setSocket()
let _io = null;

function setSocket(ioInstance) {
    _io = ioInstance;
    logger.info('webchat', 'Socket.IO instance registered');
}

class WebchatAPI {
    constructor(config = {}) {
        this.config     = config;
        this.instanceId = config.instanceId || 'webchat_default';
        this.tenantId   = config.tenantId   || config.tenant_id;
        this.provider   = 'webchat';
    }

    capabilities() {
        return {
            platform:  'webchat',
            audio:     true,
            templates: false,
            buttons:   true
        };
    }

    /**
     * Sends a message to a web chat user via Socket.IO.
     * The client subscribes to 'webchat:message' events using their senderId as room.
     *
     * @param {string} recipientId - senderId of the web user
     * @param {string} text        - message text
     * @param {Object} options     - { audioUrl, buttons }
     */
    async sendMessage(recipientId, text, options = {}) {
        try {
            if (!_io) {
                logger.error('webchat', 'Socket.IO not initialized — cannot push message');
                return false;
            }

            const payload = {
                id:        `msg_${Date.now()}`,
                text,
                sender:    'bot',
                timestamp: new Date().toISOString(),
                audioUrl:  options.audioUrl  || null,
                buttons:   options.buttons   || null
            };

            // Emit to the specific sender's room
            const effectiveTenant = this.tenantId || 'tenant_superadmin'; // Fallback if not provided
            _io.to(`webchat:${effectiveTenant}:${recipientId}`).emit('webchat:message', payload);

            // Also emit to tenant room for dashboard LiveChat monitoring
            if (this.tenantId) {
                _io.to(`tenant:${this.tenantId}`).emit('livechat:outbound', {
                    ...payload,
                    recipientId,
                    instanceId: this.instanceId
                });
            }

            logger.info('webchat', `Message pushed to ${recipientId}: ${text.substring(0, 40)}...`);
            return true;
        } catch (error) {
            logger.error('webchat', `Error pushing message to ${recipientId}`, { error: error.message });
            return false;
        }
    }

    /**
     * Health check — verifies Socket.IO is available.
     */
    async checkHealth() {
        return {
            status:    _io ? 'healthy' : 'degraded',
            platform:  'webchat',
            sockets:   _io ? _io.engine?.clientsCount || 0 : 0,
            timestamp: new Date().toISOString(),
            warning:   !_io ? 'Socket.IO not initialized' : undefined
        };
    }

    /**
     * Init — nothing to connect for webchat (it's always-on via Socket.IO).
     */
    async init() {
        logger.info('webchat', `Instance ${this.instanceId} ready`);
    }
}

module.exports = WebchatAPI;
module.exports.setSocket = setSocket;
