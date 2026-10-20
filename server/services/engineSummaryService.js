/**
 * server/services/engineSummaryService.js
 *
 * Generador de la rúbrica final para POST /sessions/:id/end de la API
 * motor (ver plan en elegant-pondering-babbage.md). UNA sola llamada a
 * IA por sesión -- mismo patrón de conversationAnalysisService.js
 * (prompt único de salida JSON estructurada, fallback real entre
 * proveedores, un trackAIUsage()), usando el helper compartido de
 * llmProviderCaller.js (sección 121 de CLAUDE.md) en vez de un
 * axios.post propio.
 *
 * 2 rúbricas, una por producto:
 * - coach ("Etapa 1"): Contenido/relevancia, Estructura STAR,
 *   Comunicación/claridad, Manejo de objeciones -- según el diseño
 *   acordado con Puentes Globales.
 * - tutor ("Etapa 2"): Vocabulario, Gramática, Fluidez/comunicación,
 *   Comprensión -- mismo criterio de 4 ejes 0-10, adaptado a una
 *   práctica de idioma en vez de una entrevista.
 */

const { callSequentialFallback, stripJsonFences } = require('./llmProviderCaller');
const { trackAIUsage } = require('./aiCostTracker');
const { MODELS } = require('../config/aiModels');

// SECURITY FIX (auditoría 43277ea, bug #4): el commit e583022 decidió que
// DeepSeek (corre en servidores en China, riesgo real de RGPD) no reciba
// conversaciones de alumnos salvo que STUDENT_ENABLE_DEEPSEEK=true esté
// puesto a mano -- mismo interruptor ya aplicado en tutorAgentService.js/
// interviewCoachAgentService.js/engineCoachAgentService.js/
// engineTutorAgentService.js. Esta rúbrica final (POST /sessions/:id/end)
// mandaba la transcripción completa a callSequentialFallback() incluyendo
// 'deepseek-chat' sin mirar ese interruptor.
const STUDENT_ENABLE_DEEPSEEK = process.env.STUDENT_ENABLE_DEEPSEEK === 'true';

const COACH_SYSTEM_PROMPT = `Sos un evaluador objetivo de simulacros de entrevista laboral. Vas a recibir la transcripción completa de una práctica de entrevista entre un alumno y un coach de IA. Tu única tarea es calificarla con una rúbrica de 4 criterios, 0 a 10 cada uno (enteros), más un comentario breve por criterio y un resumen general.

Respondé EXCLUSIVAMENTE con un JSON válido, sin texto antes ni después, con esta forma exacta:
{
  "contenido_relevancia": { "score": 0, "comment": "" },
  "estructura_star": { "score": 0, "comment": "" },
  "comunicacion_claridad": { "score": 0, "comment": "" },
  "manejo_objeciones": { "score": 0, "comment": "" },
  "overall_comment": ""
}`;

const TUTOR_SYSTEM_PROMPT = `Sos un evaluador objetivo de prácticas de idioma. Vas a recibir la transcripción completa de una clase entre un alumno y un tutor de IA. Tu única tarea es calificarla con una rúbrica de 4 criterios, 0 a 10 cada uno (enteros), más un comentario breve por criterio y un resumen general.

Respondé EXCLUSIVAMENTE con un JSON válido, sin texto antes ni después, con esta forma exacta:
{
  "vocabulario": { "score": 0, "comment": "" },
  "gramatica": { "score": 0, "comment": "" },
  "fluidez_comunicacion": { "score": 0, "comment": "" },
  "comprension": { "score": 0, "comment": "" },
  "overall_comment": ""
}`;

const PRODUCT_LABELS = { coach: 'Coach', tutor: 'Tutor' };

function transcriptToPrompt(turns, assistantLabel) {
    return turns
        .map(t => `${t.role === 'assistant' ? assistantLabel : 'Alumno'}: ${t.content}`)
        .join('\n');
}

async function generateFinalEvaluation({ product, tenantId, instanceId, orgRef, turns, systemPrompt, transcriptIntro }) {
    if (!turns || turns.length === 0) return null;

    const userPrompt = `${transcriptIntro}\n\n${transcriptToPrompt(turns, PRODUCT_LABELS[product] || 'Asistente')}\n\nDevolvé solo el JSON de la rúbrica.`;

    const candidates = [MODELS.CLAUDE, MODELS.OPENAI_CHAT, ...(STUDENT_ENABLE_DEEPSEEK ? [MODELS.DEEPSEEK] : [])];
    const result = await callSequentialFallback(
        candidates,
        systemPrompt,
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
            orgRef,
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

/**
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} params.instanceId
 * @param {string} [params.orgRef]
 * @param {Array<{role:'user'|'assistant', content:string}>} params.turns
 * @returns {Promise<object|null>} la rúbrica, o null si todos los proveedores fallaron
 */
async function generateCoachFinalEvaluation({ tenantId, instanceId, orgRef, turns }) {
    return generateFinalEvaluation({
        product: 'coach', tenantId, instanceId, orgRef, turns,
        systemPrompt: COACH_SYSTEM_PROMPT,
        transcriptIntro: 'Transcripción de la entrevista:'
    });
}

/**
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} params.instanceId
 * @param {string} [params.orgRef]
 * @param {Array<{role:'user'|'assistant', content:string}>} params.turns
 * @returns {Promise<object|null>} la rúbrica, o null si todos los proveedores fallaron
 */
async function generateTutorFinalEvaluation({ tenantId, instanceId, orgRef, turns }) {
    return generateFinalEvaluation({
        product: 'tutor', tenantId, instanceId, orgRef, turns,
        systemPrompt: TUTOR_SYSTEM_PROMPT,
        transcriptIntro: 'Transcripción de la clase:'
    });
}

module.exports = { generateCoachFinalEvaluation, generateTutorFinalEvaluation };
