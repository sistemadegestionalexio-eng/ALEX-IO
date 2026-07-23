// Shared in-memory runtime state for the WhatsApp/Baileys engine, extracted
// from whatsappSaas.js (refactor: task #35, no behavior change).
//
// These Maps are the cross-cutting state read/written by connection
// management, message handling, telemetry and several routes in
// whatsappSaas.js. This module owns them so future extracted sub-modules
// can share the same instances via require() instead of each redeclaring
// their own.
//
// NOTE (D1, see refactor plan): whatsappSaas.js's public module.exports does
// NOT re-export clientConfigs/whatsappSockets from here — that preserves the
// existing (already-broken) behavior of campaignQueueService.js/
// leadsAndBroadcast.js, which destructure those names from whatsappSaas.js
// and get `undefined` today. Do not "fix" that as a side effect of this file
// existing; it's a deliberate, separate decision the owner has to make.

const activeSessions = new Map();
const clientConfigs = new Map();
const sessionStatus = new Map();
const reconnectAttempts = new Map();
const conversationMemory = new Map(); // key: instanceId_remoteJid
const whatsappSockets = new Map(); // Shared map for Baileys sockets
const connectionStates = new Map(); // State machine: 'idle', 'connecting', 'online', 'failed'

// --- EVENT LOG SYSTEM (ring buffer per bot, max 100 events) ---
const botEventLogs = new Map(); // key: instanceId, value: Array<{timestamp, level, message, meta}>
const botAiUsage = new Map();   // key: instanceId, value: { gemini: {count, tokens}, openai: {count, tokens}, deepseek: {count, tokens} }

let ioInstance = null;
const setSocket = (io) => {
    ioInstance = io;
};
// Accessor instead of exporting the mutable `let` directly, so callers always
// see the current value even if setSocket() runs after they required this module.
const getSocket = () => ioInstance;

module.exports = {
    activeSessions,
    clientConfigs,
    sessionStatus,
    reconnectAttempts,
    conversationMemory,
    whatsappSockets,
    connectionStates,
    botEventLogs,
    botAiUsage,
    setSocket,
    getSocket,
};
