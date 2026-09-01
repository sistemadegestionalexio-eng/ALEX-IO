// promptSynthesisService.js -- Etapa 4 del pipeline multi-LLM del Prompt
// Wizard (ver plan en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md).
//
// Paso 1 (generateDraft): Claude Sonnet 5 genera el draft completo en el
// mismo schema JSON de 6 bloques ya usado por promptConsensusService.js --
// decisión confirmada con el dueño ("priorizar calidad", mismo criterio ya
// aplicado en followUpAgentService.js/promptRefinementService.js). Fallback
// a OpenAI gpt-4o-mini si Claude falla -- mismo patrón exacto que
// promptRefinementService.js's synthesizeRefinement(), con el agregado de
// circuitBreaker (que ese archivo no usa, pero promptConsensusService.js y
// promptCritiqueService.js sí -- se mantiene consistencia con los 2
// hermanos directos de este pipeline).
//
// Paso 4 (synthesizePrompt): recibe el draft + los reportes de crítica
// (Etapa 3) + los hallazgos del validador determinístico (Etapa 2), y arma
// el prompt final resolviendo todo hallazgo "critico". Mismo fallback
// Claude->OpenAI. Soporta un reintento (extraViolationsContext) para el
// gate de la Etapa 4 en promptWizardRoutes.js.

const axios = require('axios');
const circuitBreaker = require('./circuitBreaker');

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const TIMEOUT_MS = 25000; // mismo margen que promptConsensusService.js/promptCritiqueService.js

const SYNTH_SCHEMA_INSTRUCTIONS = `Respondé SOLO con este JSON exacto, sin markdown, sin texto fuera del JSON:
{
  "version": "v1",
  "constitution": {
    "no_alucinacion": "string",
    "seguridad": "string",
    "integridad_marca": "string",
    "formato_whatsapp": "string",
    "privacidad": "string"
  },
  "blocks": {
    "role_personality": "string",
    "mission": "string",
    "conversation_flow": "string",
    "objection_handling": "string",
    "format_rules": "string",
    "restrictions": "string"
  }
}`;

function stripJsonFences(text) {
    return (text || '').trim().replace(/^```(json)?\n?/i, '').replace(/\n?```$/i, '').trim();
}

async function callClaude(systemMsg, userPrompt) {
    const res = await axios.post('https://api.anthropic.com/v1/messages', {
        model: 'claude-sonnet-5',
        max_tokens: 2500,
        thinking: { type: 'disabled' },
        system: systemMsg,
        messages: [{ role: 'user', content: userPrompt }]
    }, {
        headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        timeout: TIMEOUT_MS
    });
    const text = res.data.content?.[0]?.text;
    if (!text) throw new Error('CLAUDE_EMPTY_RESPONSE');
    return text;
}

async function callOpenAI(systemMsg, userPrompt) {
    const res = await axios.post('https://api.openai.com/v1/chat/completions', {
        model: 'gpt-4o-mini',
        messages: [{ role: 'system', content: systemMsg }, { role: 'user', content: userPrompt }],
        response_format: { type: 'json_object' }
    }, { headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout: TIMEOUT_MS });
    const text = res.data.choices?.[0]?.message?.content;
    if (!text) throw new Error('OPENAI_EMPTY_RESPONSE');
    return text;
}

/** Claude primero, OpenAI como respaldo -- devuelve null si ambos fallan (el caller decide el siguiente fallback). */
async function callWithFallback(systemMsg, userPrompt) {
    if (ANTHROPIC_KEY && circuitBreaker.isAvailable('CLAUDE')) {
        try {
            const text = await callClaude(systemMsg, userPrompt);
            circuitBreaker.recordSuccess('CLAUDE');
            return { provider: 'claude-sonnet-5', json: JSON.parse(stripJsonFences(text)) };
        } catch (err) {
            circuitBreaker.recordFailure('CLAUDE', err.message);
            console.warn('[PromptSynthesis] Falló Claude, probando OpenAI:', err.response?.data?.error?.message || err.message);
        }
    }
    if (OPENAI_KEY && circuitBreaker.isAvailable('OPENAI')) {
        try {
            const text = await callOpenAI(systemMsg, userPrompt);
            circuitBreaker.recordSuccess('OPENAI');
            return { provider: 'gpt-4o-mini', json: JSON.parse(stripJsonFences(text)) };
        } catch (err) {
            circuitBreaker.recordFailure('OPENAI', err.message);
            console.warn('[PromptSynthesis] Falló OpenAI también:', err.response?.data?.error?.message || err.message);
        }
    }
    return null;
}

/**
 * Paso 1 -- genera el draft inicial. `jsonMetaPrompt` es el MISMO meta-prompt
 * ya armado por promptWizardRoutes.js (wizardInput + dataContext + schema) --
 * no se reconstruye acá para no duplicar esa lógica.
 */
async function generateDraft(jsonMetaPrompt) {
    const systemMsg = 'Eres un arquitecto de prompts para SaaS conversacional. Responde únicamente JSON válido.';
    return callWithFallback(systemMsg, jsonMetaPrompt);
}

/**
 * Paso 4 -- síntesis. Resuelve TODO hallazgo "critico" de las 3 críticas +
 * el validador determinístico; los "medio"/"menor" solo si no se
 * contradicen entre sí.
 * @param {Object} extraViolationsContext - si viene, es un reintento: las
 *   violaciones que sobrevivieron a la síntesis anterior, para forzar su
 *   corrección explícita.
 */
function buildSynthesisPrompt({ draftBlocks, critiqueReports, hardValidationPre, extraViolationsContext }) {
    const criticalFindings = [];
    const otherFindings = [];

    for (const report of (critiqueReports || [])) {
        for (const f of (report.findings || [])) {
            const withProvider = { ...f, provider: report.provider };
            (f.severity === 'critico' ? criticalFindings : otherFindings).push(withProvider);
        }
    }
    for (const v of (hardValidationPre?.violations || [])) {
        const finding = { category: 'validador_automatico', severity: v.severity, block: v.blockKey, evidence: v.evidence, suggestion: `Corregir según la regla determinística: ${v.rule}`, provider: 'hardValidator' };
        (v.severity === 'critico' ? criticalFindings : otherFindings).push(finding);
    }

    const fmt = (arr) => arr.length ? arr.map(f => `- [${f.provider}] ${f.category} en "${f.block}": "${f.evidence}" -> ${f.suggestion}`).join('\n') : 'Ninguno.';

    let prompt = `Tenés un prompt borrador generado para un asistente de IA de atención/ventas de un negocio, junto con hallazgos reales de revisión. Tu tarea es reescribir el prompt COMPLETO (los 6 bloques, no un fragmento), resolviendo TODOS los hallazgos marcados como "critico" -- son obligatorios, no opcionales. Los hallazgos "medio"/"menor" aplicalos solo si no se contradicen entre sí; ante una contradicción, priorizá siempre la opción más conservadora (nunca inventar un dato le gana a cualquier consideración de estilo).

BORRADOR ACTUAL (6 bloques, JSON):
${JSON.stringify(draftBlocks || {}, null, 2)}

HALLAZGOS CRÍTICOS (obligatorio resolver TODOS):
${fmt(criticalFindings)}

HALLAZGOS MEDIOS/MENORES (aplicar solo si no contradicen entre sí):
${fmt(otherFindings)}

${SYNTH_SCHEMA_INSTRUCTIONS}`;

    if (extraViolationsContext) {
        prompt += `\n\nIMPORTANTE -- ESTE ES UN REINTENTO: tu respuesta anterior TODAVÍA violaba estas reglas duras. Corregilas esta vez sin excepción, incluso si eso significa sacrificar redacción o extensión:\n${extraViolationsContext}`;
    }

    return prompt;
}

async function synthesizePrompt(args) {
    const systemMsg = 'Eres un editor senior de prompts para SaaS conversacional. Tu única salida es JSON válido con el schema pedido -- nunca markdown, nunca texto fuera del JSON.';
    const prompt = buildSynthesisPrompt(args);
    return callWithFallback(systemMsg, prompt);
}

module.exports = { generateDraft, synthesizePrompt, buildSynthesisPrompt };
