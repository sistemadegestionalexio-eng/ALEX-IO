/**
 * server/utils/safeCompare.js
 *
 * Primitivas de seguridad compartidas para verificación de webhooks:
 * comparación de firmas a tiempo constante y chequeo de antigüedad de
 * timestamp contra ataques de repetición.
 *
 * Auditoría de seguridad (17 oct 2026): varios webhooks comparaban su
 * HMAC calculado contra el header recibido con `!==` -- una comparación
 * de string normal filtra, por el tiempo que tarda, en qué posición
 * difieren dos strings, lo que en teoría permite reconstruir la firma
 * correcta byte a byte (timing attack). metaAuthRoutes.js's /deauthorize
 * y webhooks-email.js's verificación de Svix ya usaban
 * crypto.timingSafeEqual() a mano -- este archivo centraliza ese patrón
 * para no seguir copiándolo archivo por archivo.
 */

'use strict';

const crypto = require('crypto');

/**
 * Compara dos strings hex (firma recibida vs. firma calculada) a tiempo
 * constante. Nunca lanza una excepción -- cualquier entrada inválida
 * (undefined, vacía, largo distinto, caracteres no-hex) devuelve `false`.
 *
 * `Buffer.from(str, 'hex')` no tira excepción ante hex mal formado: corta
 * la decodificación en el primer byte inválido y devuelve lo que pudo
 * decodificar hasta ahí, más corto que el string original. Por eso se
 * valida el largo decodificado (2 caracteres hex por byte) contra el
 * largo del string de entrada antes de confiar en el buffer resultante --
 * sin este chequeo, un string "parecido a hex" pero sucio (ej. con un
 * caracter inválido al final) podría decodificar a un buffer más corto
 * que, por casualidad, coincida en largo con el esperado.
 */
function safeCompareHex(receivedHex, expectedHex) {
    if (typeof receivedHex !== 'string' || typeof expectedHex !== 'string') return false;
    if (!receivedHex || !expectedHex) return false;

    let receivedBuf, expectedBuf;
    try {
        receivedBuf = Buffer.from(receivedHex, 'hex');
        expectedBuf = Buffer.from(expectedHex, 'hex');
    } catch {
        return false;
    }

    if (receivedBuf.length * 2 !== receivedHex.length) return false;
    if (expectedBuf.length * 2 !== expectedHex.length) return false;
    if (receivedBuf.length !== expectedBuf.length) return false;

    return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

/**
 * Confirma que un timestamp de webhook (MercadoPago, Binance, etc.) no
 * tiene más de `maxSkewMs` de diferencia con el reloj real del servidor
 * -- rechaza así un payload real pero viejo, reenviado por un atacante
 * que lo interceptó.
 *
 * MercadoPago manda `ts` en milisegundos o en segundos según la versión
 * del webhook (no documentado de forma consistente) -- se autodetecta
 * por magnitud: un timestamp en milisegundos de cualquier fecha real hoy
 * (o en las próximas décadas) siempre es >= 1e12, mientras que el mismo
 * instante en segundos es del orden de 1e9-1e10. Binance manda su
 * timestamp siempre en milisegundos, así que cae naturalmente en la
 * rama >= 1e12 sin necesitar un caso aparte.
 */
function isTimestampFresh(rawTs, maxSkewMs = 5 * 60 * 1000) {
    const n = Number(rawTs);
    if (!Number.isFinite(n) || n <= 0) return false;

    const tsMs = n >= 1e12 ? n : n * 1000;
    return Math.abs(Date.now() - tsMs) <= maxSkewMs;
}

module.exports = { safeCompareHex, isTimestampFresh };
