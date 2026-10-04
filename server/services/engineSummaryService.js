/**
 * server/services/engineSummaryService.js
 *
 * Generador de la rúbrica final para POST /sessions/:id/end de la API
 * motor (ver plan en elegant-pondering-babbage.md). UNA sola llamada a
 * IA por sesión -- mismo patrón de
 * conversationAnalysisService.js (prompt único de salida JSON
 * estructurada, fallback real entre proveedores, un trackAIUsage()),
 * pero usando el helper compartido de llmProviderCaller.js (sección 121
 * de CLAUDE.md) en vez de un axios.post propio.
 *
 * Rubrica (coach, "Etapa 1"): Contenido/relevancia, Estructura STAR,
 * Comunicación/claridad, Manejo de objeciones -- cada una 0-10, según
 * el diseño ya acordado con Puentes Globales.
 */

const { callSequentialFallback, stripJsonFences } = require('./llmProviderCaller');
const { trackAIUsage } = require('./aiCostTracker');

const SYSTEM_PROMPT = `Sos un evaluador objetivo de simulacros de entrevista laboral. Vas a recibir la transcripción completa de una práctica de entrevista entre un alumno y un coach de IA. Tu única tarea es calificarla con una rúbrica de 4 criterios, 0 a 10 cada uno (enteros), más un comentario breve por criterio y un resumen general.

Respondé EXCLUSIVAMENTE con un JSON válido, sin texto antes ni después, con esta forma exacta:
{
  "contenido_relevancia": { "score": 0, "comment": "" },
  "estructura_star": { "score": 0, "comment": "" },
  "comunicacion_claridad": { "score": 0, "comment": "" },
  "manejo_objeciones": { "score": 0, "comment": "" },
  "overall_comment": ""
}`;

function transcriptToPrompt(turns) {
    return turns
        .map(t => `${t.role === 'assistant' ? 'Coach' : 'Alumno'}: ${t.content}`)
        .join('\n');
}

/**
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} params.instanceId
 * @param {Array<{role:'user'|'assistant', content:string}>} params.turns
 * @returns {Promise<object|null>} la rúbrica, o null si todos los proveedores fallaron
 */
async function generateCoachFinalEvaluation({ tenantId, instanceId, turns }) {
    if (!turns || turns.length === 0) return null;

    const userPrompt = `Transcripción de la entrevista:\n\n${transcriptToPrompt(turns)}\n\nDevolvé solo el JSON de la rúbrica.`;

    const result = await callSequentialFallback(
        ['claude-sonnet-5', 'gpt-4o-mini', 'deepseek-chat'],
        SYSTEM_PROMPT,
        userPrompt,
        { maxTokens: 700, timeout: 25000 }
    );

    if (!result) return null;

    let evaluation;
    try {
        evaluation = JSON.parse(stripJsonFences(result.text));
    } catch (_) {
        return null;
    }

    try {
        trackAIUsage({
            tenantId,
            instanceId,
            provider: result.provider,
            model: result.provider,
            tokensIn: Math.ceil(userPrompt.length / 4),
            tokensOut: Math.ceil(result.text.length / 4)
        });
    } catch (e) {
        console.warn('[EngineSummary] No se pudo trackear el costo de IA:', e.message);
    }

    return evaluation;
}

module.exports = { generateCoachFinalEvaluation };
