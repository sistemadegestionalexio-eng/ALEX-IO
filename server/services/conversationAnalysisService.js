/**
 * conversationAnalysisService.js — Módulo ALEX IO Predictivo
 * 
 * Analiza conversaciones completadas para:
 * 1. Diagnosticar el funnel de ventas
 * 2. Detectar patrones de abandono
 * 3. Generar recomendaciones automáticas
 * 4. Predecir probabilidad de cierre
 */

const { supabase } = require('./supabaseClient');
const { trackAIUsage } = require('./aiCostTracker');
const { MODELS } = require('../config/aiModels');
const axios = require('axios');

const ANALYSIS_PROMPT = `Eres un Analista Senior de Conversiones para ALEX IO, un SaaS de IA 
conversacional B2B. Tu tarea es analizar conversaciones de WhatsApp/Chat 
entre bots de IA y leads, y devolver un análisis estructurado en JSON.

REGLAS CRÍTICAS:
- Responder ÚNICAMENTE en formato JSON válido, sin texto adicional, 
  sin markdown, sin explicaciones fuera del JSON
- Si no hay suficiente información para un campo, usar null
- El score de intención de compra debe basarse en señales concretas 
  del texto, no en suposiciones

ANALIZA esta conversación y devuelve el siguiente JSON exacto:

{
  "lead_temperature": "cold|warm|hot",
  "purchase_intent_score": 1-10,
  "conversation_result": "sale_closed|lost|follow_up_needed|qualified",
  
  "funnel": {
    "abandonment_stage": "greeting|qualification|product_presentation|price_reveal|closing|payment|null",
    "main_friction_point": "string o null",
    "friction_signals": ["señal1", "señal2"]
  },
  
  "objections": [
    {
      "type": "price|shipping|trust|timing|information_missing|competitor|other",
      "quote": "texto exacto del cliente",
      "how_bot_handled": "resolved|ignored|poor_response|not_handled",
      "suggested_rebuttal": "texto concreto que el bot debería decir"
    }
  ],
  
  "client_signals": {
    "urgency_detected": true|false,
    "budget_signals": "high|medium|low|unknown",
    "decision_maker": true|false|"unknown",
    "competitor_mentioned": "nombre del competidor o null",
    "buying_timeline": "immediate|this_week|this_month|unknown"
  },
  
  "bot_performance": {
    "response_quality": "excellent|good|poor|very_poor",
    "missed_opportunities": ["oportunidad perdida 1", "oportunidad perdida 2"],
    "best_moment": "descripción del mejor momento del bot o null"
  },
  
  "recommendations": {
    "next_action": "send_follow_up|schedule_call|send_price|send_testimonials|close_now|disqualify",
    "next_action_message": "texto exacto sugerido para el próximo mensaje",
    "ad_optimization": "qué cambiar en la publicidad/landing para filtrar mejor",
    "script_improvement": "ajuste concreto al guion del bot para esta situación"
  },
  
  "predicted_close_probability": 0-100,
  "estimated_deal_value": "high|medium|low|unknown",
  "priority_follow_up": true|false
}

CONVERSACIÓN A ANALIZAR:
{CONVERSATION_TEXT}`;

/**
 * Analiza una conversación específica por su remote_jid y tenant_id
 * @param {string} [instanceId] - 17 julio 2026 (Fase B, CLAUDE.md sección
 *   52/53): opcional, backward-compatible con el único caller existente
 *   (saas.js POST /analyze-conversation, que no lo pasa). Cuando viene,
 *   se guarda en conversation_analyses.instance_id para poder atribuir el
 *   análisis a un bot específico -- un tenant puede tener varios bots.
 */
async function analyzeConversation(remoteJid, tenantId, instanceId = null) {
    // 15 julio 2026: esta función devolvía `null` en cada falla (sin
    // Supabase, error de query, conversación corta, ambos proveedores de IA
    // caídos, JSON inválido) -- la ruta que la llama nunca chequeaba eso y
    // respondía igual `success:true`, así que el dueño solo veía "No se pudo
    // generar el análisis" sin ninguna pista real de la causa. Ahora tira un
    // Error con el motivo real; analyzePeriod() ya tenía try/catch alrededor
    // del llamado, así que no rompe ese caller.
    if (!supabase) {
        throw new Error('Supabase no está disponible');
    }

    // 1. Obtener mensajes de la conversación
    const { data: messages, error } = await supabase
        .from('messages')
        .select('direction, content, created_at')
        .eq('remote_jid', remoteJid)
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: true });

    if (error) {
        throw new Error(`Error consultando mensajes: ${error.message}`);
    }

    if (!messages || messages.length < 2) {
        throw new Error('La conversación es demasiado corta para analizar (se necesitan al menos 2 mensajes).');
    }

    // Formatear la conversación
    const transcript = messages
        .map(m => `[${m.direction?.toLowerCase() === 'outbound' ? 'BOT' : 'CLIENTE'}]: ${m.content}`)
        .join('\n');

    // 2. Llamar a Gemini/OpenAI con el prompt de análisis
    const prompt = ANALYSIS_PROMPT.replace('{CONVERSATION_TEXT}', transcript);
    const geminiKey = (process.env.GEMINI_API_KEY || '').replace(/['"]/g, '').trim();
    const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

    let rawText = '';
    let usedProvider = 'gemini';
    let usedModel = 'gemini-3.5-flash';

    try {
        // 5 nov 2026 (auditoría Codex, hallazgo medio confirmado): antes
        // comparaba contra un string hardcodeado con formato real de API
        // key de Google ("evitar key inválida conocida") -- quedaba
        // versionado en el repo como si fuera una credencial real. El
        // fallback a OpenAI en el catch de abajo ya cubre el caso de una
        // key inválida o ausente, sin necesitar la comparación explícita.
        if (geminiKey) {
            try {
                console.log('[Analysis] Attempting to analyze with Gemini...');
                const response = await axios.post(
                    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${geminiKey}`,
                    { contents: [{ parts: [{ text: prompt }] }] },
                    { timeout: 15000 }
                );
                rawText = response.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            } catch (err) {
                console.warn('[Analysis] Gemini failed, checking OpenAI fallback...');
                throw err; // Disparar fallback
            }
        } else {
            throw new Error('Gemini key is missing or invalid');
        }
    } catch (fallbackToOpenAI) {
        if (openaiKey) {
            console.log(`[Analysis] Running analysis with OpenAI fallback (${MODELS.OPENAI_CHAT})...`);
            try {
                // 23 dic 2026: Chat Completions -> Responses API.
                // response_format -> text.format.
                const response = await axios.post(
                    'https://api.openai.com/v1/responses',
                    {
                        model: MODELS.OPENAI_CHAT,
                        input: [
                            { role: 'user', content: prompt }
                        ],
                        text: { format: { type: "json_object" } }
                    },
                    {
                        headers: { Authorization: `Bearer ${openaiKey}` },
                        timeout: 15000
                    }
                );
                rawText = response.data?.output_text || '';
                usedProvider = 'openai';
                usedModel = MODELS.OPENAI_CHAT;
            } catch (openAiErr) {
                throw new Error(`Gemini y OpenAI fallaron: ${openAiErr.response?.data?.error?.message || openAiErr.message}`);
            }
        } else {
            throw new Error('No hay ninguna API key de IA configurada (Gemini/OpenAI)');
        }
    }

    // 3. Parsear JSON de respuesta
    let analysis;
    try {
        const clean = rawText.replace(/```json|```/g, '').trim();
        analysis = JSON.parse(clean);
    } catch (parseErr) {
        console.warn('[Analysis] Could not parse JSON response. Raw output:', rawText);
        throw new Error('La IA devolvió una respuesta que no se pudo interpretar como JSON.');
    }

    // 4. Guardar en Supabase
    const { error: upsertErr } = await supabase.from('conversation_analyses').upsert({
        remote_jid: remoteJid,
        tenant_id: tenantId,
        ...(instanceId ? { instance_id: instanceId } : {}),
        analysis,
        lead_temperature: analysis.lead_temperature,
        purchase_intent_score: parseInt(analysis.purchase_intent_score) || null,
        predicted_close_probability: parseInt(analysis.predicted_close_probability) || null,
        next_action: analysis.recommendations?.next_action,
        priority_follow_up: !!analysis.priority_follow_up,
        created_at: new Date().toISOString()
    }, { onConflict: 'tenant_id,remote_jid' });

    if (upsertErr) {
        console.error('[Analysis] Error saving analysis in DB:', upsertErr.message);
    }

    // 5. Si es lead caliente y requiere seguimiento prioritario, notificar
    if (analysis.priority_follow_up && (analysis.predicted_close_probability || 0) > 70) {
        const { error: alertErr } = await supabase.from('lead_alerts').insert({
            tenant_id: tenantId,
            remote_jid: remoteJid,
            type: 'hot_lead',
            message: `Lead caliente detectado (${analysis.predicted_close_probability}% probabilidad de cierre). Acción sugerida: ${analysis.recommendations?.next_action_message || 'Seguimiento inmediato'}`,
            created_at: new Date().toISOString()
        });
        if (alertErr) {
            console.error('[Analysis] Error saving alert in DB:', alertErr.message);
        }
    }

    // Track AI cost (fire and forget)
    try {
        trackAIUsage({
            tenantId,
            provider: usedProvider,
            model: usedModel,
            tokensIn: Math.ceil(prompt.length / 4),
            tokensOut: Math.ceil(rawText.length / 4)
        });
    } catch (e) {
        console.warn('[Analysis] Could not log AI cost:', e.message);
    }

    return analysis;
}

/**
 * Realiza un análisis masivo de conversaciones activas/recientes
 * @param {string} [instanceId] - 17 julio 2026 (Fase B): opcional,
 *   backward-compatible (sin caller previo -- ver nota en Fase B del
 *   CLAUDE.md, esta función no tenía ningún caller real hasta ahora).
 *   Cuando viene, filtra los mensajes por bot y propaga el instanceId a
 *   cada analyzeConversation() para que quede atribuido correctamente.
 */
async function analyzePeriod(tenantId, days = 7, instanceId = null) {
    if (!supabase) return [];

    const since = new Date();
    since.setDate(since.getDate() - days);

    // Obtener los ids únicos de conversaciones con actividad reciente
    let query = supabase
        .from('messages')
        .select('remote_jid')
        .eq('tenant_id', tenantId)
        .gte('created_at', since.toISOString())
        .is('remote_jid', 'not.null');
    if (instanceId) query = query.eq('instance_id', instanceId);
    const { data: messages, error } = await query;

    if (error || !messages) {
        console.error('[Analysis] Error fetching recent messages:', error?.message);
        return [];
    }

    const uniqueJids = [...new Set(messages.map(m => m.remote_jid))];
    console.log(`[Analysis] Found ${uniqueJids.length} unique conversations to analyze for tenant ${tenantId}`);

    const results = [];
    for (const jid of uniqueJids.slice(0, 30)) { // limitamos a 30 por corrida para evitar rate limit
        try {
            const analysis = await analyzeConversation(jid, tenantId, instanceId);
            if (analysis) results.push({ remote_jid: jid, analysis });
            await new Promise(r => setTimeout(r, 600)); // rate limit delay
        } catch (err) {
            console.error(`[Analysis] Error analyzing conversation ${jid}:`, err.message);
        }
    }

    return results;
}

/**
 * Agrega análisis de la última semana para reporte
 */
async function getWeeklyReport(tenantId) {
    if (!supabase) return null;

    const since = new Date();
    since.setDate(since.getDate() - 7);

    const { data: analyses, error } = await supabase
        .from('conversation_analyses')
        .select('*')
        .eq('tenant_id', tenantId)
        .gte('created_at', since.toISOString());

    if (error) {
        console.error('[Report] Error fetching conversation analyses:', error.message);
        return null;
    }

    const totalAnalyses = analyses?.length || 0;
    if (totalAnalyses === 0) {
        return {
            total: 0,
            avgCloseProbability: 0,
            temperatureDistribution: { cold: 0, warm: 0, hot: 0 },
            topObjections: {},
            funnelDropouts: {}
        };
    }

    let sumProb = 0;
    const tempDist = { cold: 0, warm: 0, hot: 0 };
    const objectionsCount = {};
    const dropoutsCount = {};

    for (const record of analyses) {
        const item = record.analysis || {};
        sumProb += parseInt(record.predicted_close_probability) || 0;

        // Temperature
        const temp = (record.lead_temperature || 'cold').toLowerCase();
        if (tempDist[temp] !== undefined) tempDist[temp]++;

        // Funnel dropout
        const stage = item.funnel?.abandonment_stage || 'completado';
        dropoutsCount[stage] = (dropoutsCount[stage] || 0) + 1;

        // Objections
        if (Array.isArray(item.objections)) {
            for (const obj of item.objections) {
                const type = obj.type || 'other';
                objectionsCount[type] = (objectionsCount[type] || 0) + 1;
            }
        }
    }

    return {
        total: totalAnalyses,
        avgCloseProbability: Math.round(sumProb / totalAnalyses),
        temperatureDistribution: tempDist,
        topObjections: objectionsCount,
        funnelDropouts: dropoutsCount
    };
}

module.exports = { analyzeConversation, analyzePeriod, getWeeklyReport };

