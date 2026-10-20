/**
 * server/utils/whatsappOverageRates.js
 *
 * Tarifas propias (ya con margen incluido) para cobrarle al tenant el
 * exceso de mensajes de WhatsApp oficial por arriba del regalo gratis
 * de 1.000/mes de Meta (vigente desde el 1 oct 2026, confirmado contra
 * la documentación real de Meta y la calculadora oficial en vivo,
 * 20 oct 2026 -- costo real de Meta: EEUU $0.0034/msj, México
 * $0.0085/msj). Acá se redondea bien arriba para dejar margen real
 * (cubre las comisiones de Stripe/PayPal y el trabajo de facturarlo).
 *
 * Solo se cobra en países que confirmamos con evidencia real -- un país
 * no listado NO se cobra todavía (ver whatsappOverageService.js:
 * rate=0 cuenta el mensaje pero nunca descuenta saldo). Nunca inventar
 * una tarifa de un país sin verificarla primero.
 */

const FREE_MESSAGES_PER_MONTH = 1000;

// Prefijo E.164 (sin el '+') -> tarifa propia en USD por mensaje.
// Ordenado de prefijo más largo a más corto para que un match de 2+
// dígitos gane sobre uno de 1 dígito.
const RATES_BY_PREFIX = [
    { prefix: '52', country: 'MX', rate: 0.02 }, // México -- avatar real del negocio
    { prefix: '1',  country: 'US', rate: 0.01 }, // EEUU (+1 también cubre Canadá/Caribe NANP -- no distinguimos todavía, mismo criterio "no inventar" si en el futuro hace falta precisión ahí)
];

/**
 * Devuelve {country, rate} para un teléfono E.164, o null si el país
 * no está verificado todavía.
 */
function getRateForPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return null;
    for (const entry of RATES_BY_PREFIX) {
        if (digits.startsWith(entry.prefix)) return entry;
    }
    return null;
}

module.exports = { FREE_MESSAGES_PER_MONTH, RATES_BY_PREFIX, getRateForPhone };
