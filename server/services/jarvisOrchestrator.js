/**
 * server/services/jarvisOrchestrator.js
 *
 * "Jarvis" -- orquestador de IA pedido por el dueño el 1 nov 2026: Claude
 * decide y coordina, con Gemini/ChatGPT/MiniMax disponibles como una
 * herramienta de generación en CASCADA (cada uno puede fallar, el
 * siguiente lo cubre). Versión BÁSICA -- un solo tool de cascada de texto,
 * loop manual de tool-use (sin Tool Runner/Zod para no sumar una
 * dependencia nueva solo para esto).
 *
 * Reusa los 3 endpoints de proveedor YA confirmados y en uso real en
 * alexBrain.js (mismo "SMART ROUTER") -- mismas URLs, mismo shape de
 * request/response, no inventado de nuevo acá.
 *
 * ⚠️ HONESTO SOBRE LO NO VERIFICADO: este archivo nunca corrió contra la
 * API real de Anthropic en este proyecto -- la primera llamada de prueba
 * real (ver scripts/test-jarvis.js) es la que confirma que el loop de
 * tool-use funciona de punta a punta, no solo que compila.
 */
const Anthropic = require('@anthropic-ai/sdk');
const axios = require('axios');
const { MODELS } = require('../config/aiModels');
const { trackAIUsage } = require('./aiCostTracker');

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const MINIMAX_KEY = (process.env.MINIMAX_API_KEY || '').trim();
const MINIMAX_GROUP_ID = (process.env.MINIMAX_GROUP_ID || '').trim();
const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();

// 17 nov 2026 (A5): modelo hardcodeado en vez de salir de MODELS.CLAUDE --
// exactamente el problema que config/aiModels.js existe para evitar (ver
// cabecera de ese archivo). Esto cambia el modelo real usado por Jarvis
// de 'claude-sonnet-5-5' a MODELS.CLAUDE ('claude-sonnet-5' hoy) -- avisar
// antes de mergear si se quería mantener 5-5, en ese caso lo correcto es
// actualizar MODELS.CLAUDE, no volver a hardcodear acá.
const JARVIS_MODEL = MODELS.CLAUDE;

const anthropic = ANTHROPIC_KEY ? new Anthropic({ apiKey: ANTHROPIC_KEY }) : null;

const SYSTEM_PROMPT = `Sos Jarvis, el orquestador de IA de ALEX IO Systems. Tu trabajo es coordinar
tareas, no necesariamente hacerlas todas vos mismo. Para generar texto/voz
conversacional, tenés disponible la herramienta "generate_via_cascade", que
prueba Gemini, ChatGPT y MiniMax en ese orden hasta que uno responda bien --
usala cuando la tarea sea mejor resuelta por uno de esos modelos (por
ejemplo, generación rápida y barata de texto conversacional). Para análisis,
razonamiento, código o decisiones complejas, respondé vos mismo directamente,
sin usar la herramienta. Sé breve y directo en español.`;

/**
 * Intenta Gemini -> ChatGPT -> MiniMax en orden, devuelve el primero que
 * responda bien. Mismos endpoints/payloads confirmados en alexBrain.js.
 */
async function generateViaCascade(prompt) {
    const attempts = [];

    // --- GEMINI ---
    if (GEMINI_KEY) {
        try {
            // 17 nov 2026 (A6): la key en el query string queda en logs de
            // proxy y en mensajes de error (mismo problema de AB3 en
            // alexBrain.js). Google acepta el header x-goog-api-key.
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.GEMINI}:generateContent`;
            const res = await axios.post(url, {
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.7, maxOutputTokens: 1024, thinkingConfig: { thinkingBudget: 0 } }
            }, { headers: { 'x-goog-api-key': GEMINI_KEY }, timeout: 8000 });
            const text = res.data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) {
                const gUsage = res.data.usageMetadata;
                return { text, provider: 'gemini', model: MODELS.GEMINI, usage: { tokensIn: gUsage?.promptTokenCount || 0, tokensOut: gUsage?.candidatesTokenCount || 0 } };
            }
            attempts.push('gemini: respuesta vacía');
        } catch (e) {
            attempts.push(`gemini: ${e.message}`);
        }
    } else {
        attempts.push('gemini: sin API key');
    }

    // --- CHATGPT (OpenAI) ---
    if (OPENAI_KEY) {
        try {
            // 23 dic 2026: Chat Completions -> Responses API.
            const res = await axios.post('https://api.openai.com/v1/responses', {
                model: MODELS.OPENAI_CHAT,
                input: [{ role: 'user', content: prompt }]
            }, { headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout: 6000 });
            const text = res.data.output_text;
            if (text) {
                const usage = res.data.usage;
                return { text, provider: 'chatgpt', model: MODELS.OPENAI_CHAT, usage: { tokensIn: usage?.input_tokens || 0, tokensOut: usage?.output_tokens || 0 } };
            }
            attempts.push('chatgpt: respuesta vacía');
        } catch (e) {
            attempts.push(`chatgpt: ${e.message}`);
        }
    } else {
        attempts.push('chatgpt: sin API key');
    }

    // --- MINIMAX ---
    if (MINIMAX_KEY && MINIMAX_GROUP_ID) {
        try {
            const url = `https://api.minimax.chat/v1/text_generation/chat_completion_v2?GroupId=${MINIMAX_GROUP_ID}`;
            const res = await axios.post(url, {
                model: MODELS.MINIMAX_API_MODEL,
                messages: [{ role: 'user', content: prompt }],
                max_tokens: 1024
            }, { headers: { Authorization: `Bearer ${MINIMAX_KEY}`, 'Content-Type': 'application/json' }, timeout: 5000 });
            const text = res.data.choices?.[0]?.message?.content;
            if (text) {
                // MiniMax es OpenAI-compatible -- mismo shape de `usage` (ver
                // alexBrain.js, mismo criterio ya confirmado contra su doc real).
                const usage = res.data.usage;
                return { text, provider: 'minimax', model: MODELS.MINIMAX, usage: { tokensIn: usage?.prompt_tokens || 0, tokensOut: usage?.completion_tokens || 0 } };
            }
            attempts.push('minimax: respuesta vacía');
        } catch (e) {
            attempts.push(`minimax: ${e.message}`);
        }
    } else {
        attempts.push('minimax: sin API key/group id');
    }

    return { error: true, detail: `Los 3 proveedores fallaron -- ${attempts.join(' | ')}` };
}

const TOOLS = [
    {
        name: 'generate_via_cascade',
        description: 'Genera texto conversacional probando Gemini, luego ChatGPT, luego MiniMax en cascada hasta que uno responda. Usar para tareas de generación de texto/voz rápidas y baratas, no para razonamiento complejo.',
        input_schema: {
            type: 'object',
            properties: {
                prompt: { type: 'string', description: 'El prompt o tarea a generar' }
            },
            required: ['prompt']
        }
    }
];

async function executeTool(name, input) {
    if (name === 'generate_via_cascade') {
        const result = await generateViaCascade(input.prompt);
        if (result.error) return { error: result.detail };
        return { text: result.text, provider_used: result.provider, model_used: result.model, usage: result.usage };
    }
    return { error: `herramienta desconocida: ${name}` };
}

/**
 * Loop principal de Jarvis. `task` es la instrucción del usuario/sistema.
 * Devuelve { text, toolsUsed } -- `toolsUsed` lista qué proveedores
 * terminó usando la cascada, si la usó.
 */
async function runJarvis(task) {
    if (!anthropic) {
        return { text: null, error: 'ANTHROPIC_API_KEY no configurada -- Jarvis no puede correr.' };
    }

    const messages = [{ role: 'user', content: task }];
    const toolsUsed = [];

    for (let i = 0; i < 4; i++) {
        const response = await anthropic.messages.create({
            model: JARVIS_MODEL,
            max_tokens: 2048,
            system: SYSTEM_PROMPT,
            tools: TOOLS,
            messages
        });

        // 17 nov 2026 (A7), corregido 18 nov (segundo verdict del dueño):
        // Jarvis no tiene tenantId (herramienta de SuperAdmin, sin
        // contexto de tenant -- ver jarvisRoutes.js). Se registra con
        // scope:'platform' -- misma tabla ai_usage_logs que todo lo
        // demás (el dueño rechazó una tabla separada: "los costos
        // quedarían en dos lugares y nadie suma"), tenant_id queda NULL,
        // y trackAIUsage() nunca llama increment_ai_spend para este
        // scope. Ver aiCostTracker.js y sql/84_AI_COST_SCOPE.sql.
        trackAIUsage({ scope: 'platform', instanceId: null, provider: 'anthropic', model: JARVIS_MODEL, tokensIn: response.usage?.input_tokens || 0, tokensOut: response.usage?.output_tokens || 0 });

        if (response.stop_reason !== 'tool_use') {
            const text = response.content.find(b => b.type === 'text')?.text || '';
            return { text, toolsUsed };
        }

        messages.push({ role: 'assistant', content: response.content });

        const toolResults = [];
        for (const block of response.content) {
            if (block.type !== 'tool_use') continue;
            const result = await executeTool(block.name, block.input);
            if (result.provider_used) toolsUsed.push(result.provider_used);
            if (result.usage) {
                trackAIUsage({ scope: 'platform', instanceId: null, provider: result.provider_used, model: result.model_used, tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut });
            }
            toolResults.push({
                type: 'tool_result',
                tool_use_id: block.id,
                content: JSON.stringify(result),
                is_error: !!result.error
            });
        }
        messages.push({ role: 'user', content: toolResults });
    }

    return { text: null, error: 'Jarvis no terminó en 4 iteraciones -- posible loop.' };
}

module.exports = { runJarvis, generateViaCascade };
