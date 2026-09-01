// promptPipelineAuditService.js -- Etapa 5 del pipeline multi-LLM del
// Prompt Wizard (ver plan en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md).
//
// Registra CADA corrida del pipeline (no solo las que el usuario decide
// guardar, a diferencia de promptService.js's prompt_versions) para poder
// auditar sesgo de proveedor con el tiempo -- ej. "¿un proveedor específico
// sistemáticamente no aporta hallazgos útiles?".
//
// Fire-and-forget, mismo patrón exacto que aiCostTracker.trackAIUsage():
// nunca bloquea la respuesta real al usuario del wizard, y si la tabla
// todavía no existe (la migración 45 es manual, pendiente de que la corra
// el dueño), falla en silencio con un warning -- no un error real.

const { supabase } = require('./supabaseClient');

/**
 * @param {Object} params
 * @param {string} [params.tenantId]
 * @param {string} [params.instanceId]
 * @param {Object} [params.wizardInput]
 * @param {Object} [params.draftBlocks]
 * @param {string} [params.draftProvider]
 * @param {Array}  [params.critiqueReports]
 * @param {string[]} [params.critiqueAttempted]
 * @param {string[]} [params.critiqueErrors]
 * @param {boolean}  [params.critiqueUnavailable]
 * @param {Object} [params.hardValidationPre]
 * @param {Object} [params.synthesisBlocks]
 * @param {string} [params.synthesisProvider]
 * @param {Object} [params.hardValidationPost]
 * @param {boolean} [params.retried]
 * @param {'delivered'|'needs_human_review'|'fallback_consensus'|'fallback_template'} params.finalStatus
 * @param {string} [params.finalPromptText]
 */
function recordPipelineRun({
    tenantId, instanceId, wizardInput, draftBlocks, draftProvider,
    critiqueReports, critiqueAttempted, critiqueErrors, critiqueUnavailable,
    hardValidationPre, synthesisBlocks, synthesisProvider, hardValidationPost,
    retried, finalStatus, finalPromptText
}) {
    if (!supabase) return;

    setImmediate(async () => {
        try {
            const { error } = await supabase.from('prompt_pipeline_runs').insert({
                tenant_id: tenantId || null,
                instance_id: instanceId || null,
                wizard_input: wizardInput || null,
                draft_blocks: draftBlocks || null,
                draft_provider: draftProvider || null,
                critique_reports: critiqueReports || null,
                critique_attempted: critiqueAttempted || null,
                critique_errors: critiqueErrors || null,
                critique_unavailable: !!critiqueUnavailable,
                hard_validation_pre: hardValidationPre || null,
                synthesis_blocks: synthesisBlocks || null,
                synthesis_provider: synthesisProvider || null,
                hard_validation_post: hardValidationPost || null,
                retried: !!retried,
                final_status: finalStatus,
                final_prompt_text: finalPromptText || null,
                created_at: new Date().toISOString()
            });
            if (error) {
                console.warn('[PromptPipelineAudit] No se pudo registrar la corrida (no bloquea el wizard):', error.message);
            }
        } catch (e) {
            console.warn('[PromptPipelineAudit] Error inesperado registrando la corrida:', e.message);
        }
    });
}

module.exports = { recordPipelineRun };
