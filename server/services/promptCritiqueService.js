// promptCritiqueService.js -- Etapa 3 del pipeline multi-LLM del Prompt
// Wizard (ver plan en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md).
//
// Llama a 3 proveedores DISTINTOS en paralelo (sin dependencia entre ellos)
// con el MISMO rubro fijo de 5 categorías, para que la crítica cubra
// ángulos que un solo modelo (o el "consenso" de 2 proveedores ya existente
// en promptConsensusService.js, que solo mejora redacción) no puede
// detectar por sí solo: dato inventado, bucle de insistencia, tono
// desalineado del rubro real, objeción genérica, contradicción de formato.
//
// Reusa los MISMOS breakers del circuit breaker compartido ('OPENAI',
// 'CLAUDE', 'DEEPSEEK') que ya usan alexBrain.js (chat en tiempo real) y
// promptConsensusService.js (consenso de generación) -- un proveedor
// marcado muerto en cualquiera de esos dos lugares se trata como muerto
// acá también, sin wiring extra.
//
// Nota importante: este archivo NO se cablea todavía en
// promptWizardRoutes.js -- eso es la Etapa 4 (síntesis + reintento +
// reescritura completa de /generate-prompt). Se construye y verifica en
// aislamiento primero, mismo criterio ya usado en las etapas 1 y 2.

const axios = require('axios');
const { z } = require('zod');
const circuitBreaker = require('./circuitBreaker');

const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const DEEPSEEK_KEY = (process.env.DEEPSEEK_API_KEY || '').trim();

// Mismo margen que promptConsensusService.js -- Claude necesita más de 15s
// para devolver un JSON largo con thinking desactivado (confirmado en vivo
// en la Fase A del wizard, 17 julio 2026). Los 3 corren en paralelo
// (Promise.allSettled), así que subir el límite individual no suma tiempo
// total, solo le da margen real al más lento.
const TIMEOUT_MS = 25000;

const CRITIQUE_CATEGORIES = ['dato_inventado', 'bucle_insistencia', 'tono_desalineado', 'objecion_generica', 'formato'];
const SEVERITIES = ['critico', 'medio', 'menor'];

const findingSchema = z.object({
    category: z.enum(CRITIQUE_CATEGORIES),
    severity: z.enum(SEVERITIES),
    block: z.string(),
    evidence: z.string(),
    suggestion: z.string()
});
const critiqueResponseSchema = z.object({ findings: z.array(findingSchema) });

const CRITIC_SYSTEM_MSG = 'Sos un crítico experto de prompts para asistentes de IA conversacionales de SaaS. Respondé únicamente JSON válido, sin markdown, sin texto fuera del JSON.';

function buildRubricPrompt(draftBlocks, wizardInput) {
    const w = wizardInput || {};
    const confirmedFacts = [
        `Precio confirmado: ${w.pricing?.confirmed || 'NINGUNO -- cualquier precio mencionado en el prompt es inventado'}`,
        `Promoción/trial/garantía confirmada: ${w.promo?.confirmed || 'NINGUNA -- cualquier mención de oferta es inventada'}`,
        `Restricciones duras adicionales declaradas por el negocio: ${w.hardRestrictions || 'ninguna'}`
    ].join('\n');

    return `Vas a revisar un system prompt generado para un asistente de IA de atención/ventas de un negocio.
Tu tarea NO es reescribir el prompt. Es encontrar problemas específicos en estas 5 categorías, devolviendo SOLO un JSON con la lista de hallazgos (schema al final). No agregues texto fuera del JSON.

CATEGORÍA 1 -- dato_inventado (la más crítica):
¿El prompt afirma, sugiere o deja abierta la puerta a que el bot mencione un precio, plazo, promoción, trial, garantía o funcionalidad que NO fue confirmada explícitamente en los datos de origen (ver abajo)? Marcá como crítico incluso frases ambiguas tipo "planes accesibles" o "podés probarlo gratis" si no hay una fuente confirmada para eso.

CATEGORÍA 2 -- bucle_insistencia:
¿La regla de manejo de rechazo del usuario puede generar que el bot proponga la misma cosa repetidamente sin importar que el usuario ya dijo que no? ¿Hay un tope claro o una condición de salida (ej. "solo si el usuario muestra interés nuevo")?

CATEGORÍA 3 -- tono_desalineado:
¿El tono/formalidad/uso de emojis del prompt coincide con el rubro real del negocio? Marcá si el prompt suena a "vendedor entusiasta" genérico sin conexión real con el rubro específico.

CATEGORÍA 4 -- objecion_generica:
¿Las respuestas a objeciones son específicas del negocio (usan datos reales que dio el cliente) o son plantillas genéricas que servirían para cualquier rubro?

CATEGORÍA 5 -- formato:
¿Las reglas de formato (largo de mensaje, emojis, estructura) son consistentes entre sí? ¿Hay contradicciones?

Para cada hallazgo, asigná severidad:
- critico: puede generar una promesa falsa al cliente final o un comportamiento agresivo/pesado
- medio: afecta calidad pero no genera riesgo directo
- menor: mejora cosmética

Datos confirmados del negocio (para contrastar contra el prompt -- lo que NO está acá nunca debe aparecer como un hecho en el prompt):
${confirmedFacts}

Prompt a revisar (6 bloques, formato JSON):
${JSON.stringify(draftBlocks || {}, null, 2)}

Respondé SOLO con este JSON exacto, sin markdown:
{"findings": [{"category": "dato_inventado|bucle_insistencia|tono_desalineado|objecion_generica|formato", "severity": "critico|medio|menor", "block": "nombre del bloque donde está el problema", "evidence": "frase textual del prompt que motiva el hallazgo", "suggestion": "cómo corregirlo"}]}
Si no encontrás ningún problema real, devolvé {"findings": []} -- no inventes hallazgos para tener algo que decir.`;
}

function stripJsonFences(text) {
    return (text || '').trim().replace(/^```(json)?\n?/i, '').replace(/\n?```$/i, '').trim();
}

const PROVIDERS = {
    'gpt-4o-mini': async (prompt) => {
        const res = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            messages: [{ role: 'system', content: CRITIC_SYSTEM_MSG }, { role: 'user', content: prompt }]
        }, { headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout: TIMEOUT_MS });
        const text = res.data.choices?.[0]?.message?.content;
        if (!text) throw new Error('OPENAI_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('OPENAI');
        return text;
    },
    'claude-sonnet-5': async (prompt) => {
        const res = await axios.post('https://api.anthropic.com/v1/messages', {
            model: 'claude-sonnet-5',
            max_tokens: 2000,
            thinking: { type: 'disabled' },
            system: CRITIC_SYSTEM_MSG,
            messages: [{ role: 'user', content: prompt }]
        }, {
            headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
            timeout: TIMEOUT_MS
        });
        const text = res.data.content?.[0]?.text;
        if (!text) throw new Error('CLAUDE_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('CLAUDE');
        return text;
    },
    'deepseek-chat': async (prompt) => {
        const res = await axios.post('https://api.deepseek.com/v1/chat/completions', {
            model: 'deepseek-chat',
            messages: [{ role: 'system', content: CRITIC_SYSTEM_MSG }, { role: 'user', content: prompt }]
        }, { headers: { Authorization: `Bearer ${DEEPSEEK_KEY}` }, timeout: TIMEOUT_MS });
        const text = res.data.choices?.[0]?.message?.content;
        if (!text) throw new Error('DEEPSEEK_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('DEEPSEEK');
        return text;
    }
};

const BREAKER_NAME = { 'gpt-4o-mini': 'OPENAI', 'claude-sonnet-5': 'CLAUDE', 'deepseek-chat': 'DEEPSEEK' };

function healthyProviders() {
    const priority = [
        ['gpt-4o-mini', OPENAI_KEY, 'OPENAI'],
        ['claude-sonnet-5', ANTHROPIC_KEY, 'CLAUDE'],
        ['deepseek-chat', DEEPSEEK_KEY, 'DEEPSEEK']
    ];
    return priority.filter(([, key, breakerName]) => key && circuitBreaker.isAvailable(breakerName)).map(([name]) => name);
}

/**
 * Corre la crítica de los 3 proveedores en paralelo.
 * Degradación: 0 proveedores sanos o 0 respuestas válidas -> critique_unavailable=true
 * (el caller, Etapa 4, decide qué hacer -- seguir solo con el validador duro).
 * @returns {{reports: Array<{provider:string, findings: Array}>, attempted: string[], errors: string[], critique_unavailable: boolean}}
 */
async function generateCritiques(draftBlocks, wizardInput) {
    const rubricPrompt = buildRubricPrompt(draftBlocks, wizardInput);
    const candidates = healthyProviders();

    if (candidates.length === 0) {
        return { reports: [], attempted: [], errors: ['no_healthy_providers'], critique_unavailable: true };
    }

    const results = await Promise.allSettled(
        candidates.map(name =>
            PROVIDERS[name](rubricPrompt)
                .then(text => ({ provider: name, text }))
                .catch(err => {
                    circuitBreaker.recordFailure(BREAKER_NAME[name], err.message);
                    throw err;
                })
        )
    );

    const reports = [];
    const errors = [];
    for (const r of results) {
        if (r.status !== 'fulfilled') {
            errors.push(r.reason?.message || 'unknown_error');
            continue;
        }
        try {
            const parsedJson = JSON.parse(stripJsonFences(r.value.text));
            const validated = critiqueResponseSchema.safeParse(parsedJson);
            if (validated.success) {
                reports.push({ provider: r.value.provider, findings: validated.data.findings });
            } else {
                errors.push(`${r.value.provider}_INVALID_SCHEMA: ${validated.error.issues?.[0]?.message || 'shape mismatch'}`);
            }
        } catch (e) {
            errors.push(`${r.value.provider}_INVALID_JSON: ${e.message}`);
        }
    }

    return { reports, attempted: candidates, errors, critique_unavailable: reports.length === 0 };
}

module.exports = { generateCritiques, buildRubricPrompt, CRITIQUE_CATEGORIES, SEVERITIES, critiqueResponseSchema };
