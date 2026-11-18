// server/services/whatsapp/messageSyncGuard.js
// 18 nov 2026 (BB1, corrección de verdict) -- extraído a su propio módulo
// (sin dependencias) para poder testearlo sin requerir whatsappSaas.js
// completo, que abre sockets reales de Baileys al cargarse.
//
// Lista negra, no blanca: los `type` de 'messages.upsert' que SABEMOS que
// son historial/sync de Baileys al reconectar, no mensajes nuevos reales.
// Cualquier `type` ausente o desconocido se trata como notify real -- un
// valor que no reconocemos no es evidencia de que sea historial, y dejar
// de contestar TODO por un campo ausente/nuevo de Baileys sería peor que
// el bug que esto corrige.
const HISTORICAL_SYNC_UPSERT_TYPES = new Set(['append']);

function isHistoricalMessageSync(type) {
    return HISTORICAL_SYNC_UPSERT_TYPES.has(type);
}

module.exports = { isHistoricalMessageSync, HISTORICAL_SYNC_UPSERT_TYPES };
