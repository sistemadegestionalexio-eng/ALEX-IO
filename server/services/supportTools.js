/**
 * server/services/supportTools.js
 *
 * Tools de function-calling para el modo "soporte técnico" del Agente de
 * Voz entrante (ver plan en elegant-pondering-babbage.md). Mismo
 * principio ya aplicado en el resto del proyecto para acciones
 * consecuentes (bookingTools.js/quoteTools.js/dialerAgentService.js):
 * NUNCA confiar en el texto libre de la IA como prueba de un resultado --
 * si el problema quedó resuelto se captura con una tool que escribe un
 * valor estructurado en la base real, no se infiere de la respuesta.
 *
 * El contenido de soporte (troubleshooting) es consulta libre, no una
 * currícula secuencial como el tutor de idiomas -- por eso acá sí se usa
 * el RAG ya existente (ragService.js/document_chunks), a diferencia del
 * tutor donde se rechazó explícitamente.
 */
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { queryKnowledgeBase } = require('./ragService');
const { logAgentAction } = require('../utils/agentActionLog');

const db = () => supabaseAdmin || supabase;

function getSupportToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'search_knowledge_base',
                description: 'Busca en la base de conocimiento del negocio (documentos cargados por el tenant) información para resolver la consulta del cliente. Usar siempre antes de intentar responder una pregunta técnica concreta.',
                parameters: {
                    type: 'object',
                    properties: {
                        query: { type: 'string', description: 'La pregunta o problema del cliente, en sus propias palabras' }
                    },
                    required: ['query']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'log_resolution',
                description: 'Registra el resultado REAL de la llamada una vez que la conversación llega a una conclusión -- resuelto o no. Usar una sola vez, al final, nunca antes de haber intentado ayudar.',
                parameters: {
                    type: 'object',
                    properties: {
                        resolved: { type: 'boolean', description: 'Si el problema del cliente quedó resuelto en esta llamada' },
                        summary: { type: 'string', description: 'Resumen breve del problema y lo que se hizo' },
                        category: { type: 'string', description: 'Categoría del problema (ej: "conexión", "facturación", "producto")' }
                    },
                    required: ['resolved', 'summary']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'transfer_to_human',
                description: 'Transfiere la llamada a un operador humano REAL. Usar cuando la persona lo pide explícitamente, o cuando el problema no se puede resolver con la información disponible.',
                parameters: {
                    type: 'object',
                    properties: {
                        reason: { type: 'string', description: 'Motivo breve de la transferencia' }
                    },
                    required: ['reason']
                }
            }
        }
    ];
}

async function executeSupportTool(name, args, context) {
    const { tenantId, instanceId, callLogId } = context;

    if (name === 'search_knowledge_base') {
        const query = String(args.query || '').trim();
        if (!query) return { error: 'empty_query' };
        const result = await queryKnowledgeBase(tenantId, instanceId, query, 3);
        if (!result) return { found: false, message: 'Sin resultados relevantes en la base de conocimiento.' };
        return { found: true, content: result };
    }

    if (name === 'log_resolution') {
        const resolved = !!args.resolved;
        const summary = String(args.summary || '').slice(0, 2000);
        const category = args.category ? String(args.category).slice(0, 100) : null;
        if (callLogId) {
            await db().from('support_call_log').update({
                resolved,
                outcome: { summary, category },
                status: 'completed',
                updated_at: new Date().toISOString()
            }).eq('id', callLogId).eq('tenant_id', tenantId);
        }
        logAgentAction({ tenantId, agentName: 'soporte', actionType: 'resolution_logged', summary, metadata: { resolved, category, callLogId } });
        return { recorded: true, resolved, summary };
    }

    if (name === 'transfer_to_human') {
        if (callLogId) {
            await db().from('support_call_log').update({
                transferred_to_human: true,
                updated_at: new Date().toISOString()
            }).eq('id', callLogId).eq('tenant_id', tenantId);
        }
        logAgentAction({ tenantId, agentName: 'soporte', actionType: 'transfer_to_human', summary: args.reason || 'sin especificar', metadata: { callLogId } });
        return { transfer_requested: true, reason: args.reason || 'sin especificar' };
    }

    return { error: `unknown_tool_${name}` };
}

module.exports = { getSupportToolDefinitions, executeSupportTool };
