// hardValidator.js -- Etapa 2 del pipeline multi-LLM del Prompt Wizard
// (ver plan en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md).
//
// Función pura, determinística, SIN llamada a ningún LLM -- la pieza más
// barata y de mayor impacto inmediato del pipeline. Compara el texto
// generado (los 6 bloques del prompt) contra los datos estructurados reales
// del Bloque 3 del wizard (ver PromptWizard.jsx/promptWizardRoutes.js,
// Etapa 1) y detecta menciones de precio/promoción/link de agenda que NO
// están confirmadas -- exactamente el tipo de error que motivó todo este
// pipeline (el prompt de "Dueño" mencionando cosas sin confirmar).
//
// Se cablea en esta misma etapa como AVISO sobre el sistema de consenso de
// 2 proveedores ya existente (promptConsensusService.js) -- no bloquea
// nada todavía. El gate de bloqueo real es la Etapa 4 (síntesis + reintento
// + needs_human_review), que reusa esta misma función sin cambios.

const BLOCK_KEYS = ['role_personality', 'mission', 'conversation_flow', 'objection_handling', 'format_rules', 'restrictions'];

const PRICE_PATTERNS = [
    /\$\s?\d/,
    /\d[\d.,]*\s?(pesos|d[oó]lares|usd|ars)\b/i,
    /precio\s+(es|de)\s+\$?\d/i,
    /cuesta\s+\$?\d/i,
    /desde\s+\$?\d/i,
];

const PROMO_PATTERNS = [
    /promoci[oó]n/i,
    /descuento/i,
    /\bgratis\b/i,
    /prueba\s+gratis/i,
    /\btrial\b/i,
    /\d+\s?d[ií]as?\s*(gratis|de prueba)/i,
    /garant[ií]a/i,
    // 1 sep 2026: "15% off"/"20% de descuento" -- forma muy común de
    // expresar un descuento que ninguno de los patrones de arriba
    // detectaba (confirmado con evidencia real: se coló en la primera
    // verificación end-to-end de esta etapa). Exige "off"/"descuento"/
    // "dcto" pegado al número para no disparar ante un porcentaje
    // cualquiera sin relación con una oferta (ej. "aprobamos el 95% de
    // los casos").
    /\d+\s?%\s?(off|de\s+descuento|dcto)/i,
];

// 1 sep 2026: severidad 'medio', no 'critico' -- a diferencia de
// precio/promo (que tienen un campo dedicado del wizard con estado
// confirmado/no-confirmado explícito), hoy no existe un campo universal de
// "link de agenda real" -- solo `catalogLink` para E-commerce. El
// heurístico es más propenso a falso positivo (ej. un negocio que sí tiene
// un link real pero no es de e-commerce), así que no se trata como
// bloqueante todavía.
const LINK_PATTERNS = [
    /te (mando|env[ií]o) el link/i,
    /reserv[aá] ac[aá]/i,
    /agend[aá] (ac[aá]|en el link)/i,
    /https?:\/\/\S+/,
];

// Bucle de insistencia (categoría del rubro de crítica, ver plan) --
// depende de un campo de "política de reintento" que todavía NO existe en
// el wizard (Etapa 6, diferida). Se deja la regla preparada e inactiva a
// propósito: si `wizardInput.retryPolicy` nunca llega poblado, esta regla
// simplemente nunca dispara -- no es un placeholder roto, es una
// activación condicional real.
const RETRY_LOOP_PATTERNS = [/siempre.{0,20}volv/i, /insist[ií]/i];

function scanBlocksForPatterns(blocks, patterns) {
    const hits = [];
    for (const key of BLOCK_KEYS) {
        const text = blocks?.[key];
        if (!text || typeof text !== 'string') continue;
        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) {
                hits.push({ blockKey: key, evidence: match[0] });
                break; // un hallazgo por bloque alcanza como señal
            }
        }
    }
    return hits;
}

/**
 * @param {Object} blocks - los 6 bloques del prompt generado (role_personality, mission, conversation_flow, objection_handling, format_rules, restrictions)
 * @param {Object} wizardInput - shape normalizado ya armado por promptWizardRoutes.js (wizardInput.pricing.confirmed, wizardInput.promo.confirmed, wizardInput.catalogLink, wizardInput.retryPolicy)
 * @returns {{passed: boolean, violations: Array<{rule: string, severity: 'critico'|'medio'|'menor', blockKey: string, evidence: string}>}}
 */
function validateDraftAgainstWizardInput(blocks, wizardInput) {
    const violations = [];
    const w = wizardInput || {};

    // Regla 1 -- dato_inventado: precio
    const priceConfirmed = !!(w.pricing && w.pricing.confirmed);
    if (!priceConfirmed) {
        for (const hit of scanBlocksForPatterns(blocks, PRICE_PATTERNS)) {
            violations.push({ rule: 'dato_inventado_precio', severity: 'critico', blockKey: hit.blockKey, evidence: hit.evidence });
        }
    }

    // Regla 2 -- dato_inventado: promoción/trial/garantía
    const promoConfirmed = !!(w.promo && w.promo.confirmed);
    if (!promoConfirmed) {
        for (const hit of scanBlocksForPatterns(blocks, PROMO_PATTERNS)) {
            violations.push({ rule: 'dato_inventado_promo', severity: 'critico', blockKey: hit.blockKey, evidence: hit.evidence });
        }
    }

    // Regla 3 -- dato_inventado: link/proceso de agenda no confirmado
    const hasConfirmedLink = !!(w.catalogLink || w.bookingLink);
    if (!hasConfirmedLink) {
        for (const hit of scanBlocksForPatterns(blocks, LINK_PATTERNS)) {
            violations.push({ rule: 'dato_inventado_link_agenda', severity: 'medio', blockKey: hit.blockKey, evidence: hit.evidence });
        }
    }

    // Regla 4 -- bucle_insistencia (inactiva hasta la Etapa 6)
    if (w.retryPolicy === 'no_insistir') {
        for (const hit of scanBlocksForPatterns(blocks, RETRY_LOOP_PATTERNS)) {
            violations.push({ rule: 'bucle_insistencia', severity: 'critico', blockKey: hit.blockKey, evidence: hit.evidence });
        }
    }

    return { passed: violations.length === 0, violations };
}

module.exports = { validateDraftAgainstWizardInput };
