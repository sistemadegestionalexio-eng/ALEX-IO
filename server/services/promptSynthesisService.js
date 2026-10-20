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

const { callSequentialFallback, stripJsonFences } = require('./llmProviderCaller');
const { FALLBACK_CHAINS } = require('../config/aiModels');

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

/** Claude primero, OpenAI como respaldo -- devuelve null si ambos fallan (el caller decide el siguiente fallback). */
async function callWithFallback(systemMsg, userPrompt) {
    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        systemMsg,
        userPrompt,
        { maxTokens: 2500, timeout: TIMEOUT_MS, jsonMode: true }
    );
    if (!result) {
        console.warn('[PromptSynthesis] Falló Claude y OpenAI también -- ningún proveedor disponible.');
        return null;
    }
    try {
        return { provider: result.provider, json: JSON.parse(stripJsonFences(result.text)) };
    } catch (err) {
        console.warn(`[PromptSynthesis] Respuesta de ${result.provider} no es JSON válido:`, err.message);
        return null;
    }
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
