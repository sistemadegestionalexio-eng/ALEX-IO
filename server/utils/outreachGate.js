/**
 * server/utils/outreachGate.js
 *
 * 30 oct 2026 -- Fase 2 del plan de integración de Harvey
 * (github.com/ethanplusai/harvey, MIT): puerto del patrón de `gate.py`
 * (chequeos determinísticos antes de que cualquier mensaje salga) --
 * reescrito desde cero para JS/sintaxis de plantillas de ALEX IO, no una
 * traducción línea por línea del Python real.
 *
 * Sin consumidor todavía a propósito: la Fase 4 del plan (un pipeline de
 * outreach saliente por WhatsApp para la prospección propia del dueño,
 * inspirado en el outbox/aprobación de Harvey) no fue aprobada en esta
 * ronda -- esto queda como utilidad lista, pura y testeada, para cuando
 * se construya ese pipeline (o cualquier otro envío automatizado futuro)
 * sin tener que escribir esta lógica de cero en ese momento.
 */

// Mismo estilo de variable que ya usa Campañas de Growth ({nombre}, {bot},
// {etiqueta} -- ver client/src/components/BroadcastCampaign.jsx) -- si una
// de estas quedó sin reemplazar en el texto final, es un bug real a atajar
// antes de enviar, no un falso positivo.
const UNRENDERED_VAR_RE = /\{\{?\s*[\w.]+\s*\}?\}/g;

/**
 * @param {string} text
 * @param {object} [opts]
 * @param {string[]} [opts.allowedDomains] -- dominios permitidos en links (sin protocolo, ej. "alexio.online"). Vacío = no restringe.
 * @param {string[]} [opts.forbiddenPhrases] -- frases prohibidas, case-insensitive.
 * @param {number} [opts.maxLength]
 * @returns {{ok: boolean, violations: {type: string, detail: string}[]}}
 */
function checkOutreachMessage(text, opts = {}) {
    const { allowedDomains = [], forbiddenPhrases = [], maxLength = 1000 } = opts;
    const violations = [];

    if (typeof text !== 'string' || !text.trim()) {
        return { ok: false, violations: [{ type: 'empty_message', detail: 'El mensaje está vacío' }] };
    }

    const unrendered = text.match(UNRENDERED_VAR_RE);
    if (unrendered) {
        violations.push({ type: 'unrendered_variable', detail: `Variable(s) sin reemplazar: ${unrendered.join(', ')}` });
    }

    for (const phrase of forbiddenPhrases) {
        if (phrase && text.toLowerCase().includes(phrase.toLowerCase())) {
            violations.push({ type: 'forbidden_phrase', detail: phrase });
        }
    }

    const urls = text.match(/https?:\/\/[^\s)]+/g) || [];
    for (const raw of urls) {
        let host;
        try {
            host = new URL(raw).hostname.replace(/^www\./i, '').toLowerCase();
        } catch {
            violations.push({ type: 'invalid_url', detail: raw });
            continue;
        }
        if (allowedDomains.length && !allowedDomains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`))) {
            violations.push({ type: 'foreign_domain_link', detail: raw });
        }
    }

    if (text.length > maxLength) {
        violations.push({ type: 'too_long', detail: `${text.length}/${maxLength} caracteres` });
    }

    return { ok: violations.length === 0, violations };
}

module.exports = { checkOutreachMessage };
