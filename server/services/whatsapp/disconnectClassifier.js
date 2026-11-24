// server/services/whatsapp/disconnectClassifier.js
// 18 nov 2026 (BB2) -- extraído a su propio módulo sin dependencias para
// poder testearlo sin requerir whatsappSaas.js completo (abre sockets
// reales de Baileys al cargarse).
//
// Baileys llama 440 "connectionReplaced": el mismo número se conectó
// desde otro lado (otro worker, el teléfono, una sesión duplicada). NO es
// un logout. Tratarlo como fatal (clearState() + pedir QR nuevo) es
// destructivo sin necesidad -- puede sacar al dueño de una sesión que
// seguía siendo válida. Se reintenta con el mismo backoff que cualquier
// otro corte transitorio, sin borrar credenciales.
const FATAL_CODES = [403, 405, 406, 409, 410];

/**
 * @param {number|null} closeCode - código de cierre de la conexión (lastDisconnect)
 * @param {number} loggedOutCode - DisconnectReason.loggedOut de Baileys (401)
 */
function classifyDisconnect(closeCode, loggedOutCode) {
    const isFatal = FATAL_CODES.includes(closeCode);
    const isLoggedOut = closeCode === loggedOutCode;
    const isConflict = closeCode === 440;
    const shouldReconnect = (!isFatal && !isLoggedOut) || isConflict;
    return { isFatal, isLoggedOut, isConflict, shouldReconnect };
}

module.exports = { classifyDisconnect, FATAL_CODES };
