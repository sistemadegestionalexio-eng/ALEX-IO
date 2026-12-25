/**
 * ALEX IO - Catálogo centralizado de IDs de modelos de IA
 *
 * 20 octubre 2026: antes de este archivo, el ID real de cada modelo
 * ('claude-sonnet-5', 'gpt-4o-mini', 'deepseek-chat', 'gemini-3.5-flash',
 * etc.) estaba escrito como texto suelto en ~36 archivos distintos, sin
 * ningún lugar único. Esto ya causó bugs reales 3 veces en este proyecto
 * (Claude 3.5 Sonnet retirado, después Claude 3 Haiku retirado) -- cada
 * vez hubo que buscar a mano en varios archivos dónde estaba el nombre
 * viejo, y mientras tanto esa función fallaba en silencio (ver CLAUDE.md
 * secciones 22, 33, 52, 121).
 *
 * Mismo criterio que config/plans.js (fuente única para precios de
 * planes): el día que un proveedor retire/renombre un modelo, se edita
 * UN SOLO VALOR acá, no se persigue el string viejo archivo por archivo.
 *
 * No reemplaza el fallback entre PROVEEDORES (eso ya existe y funciona
 * bien -- ver alexBrain.js's selectModel()/llmProviderCaller.js) --
 * complementa: aunque el ID de un modelo puntual quede desactualizado,
 * la cascada entre proveedores sigue funcionando con los otros 3. Lo que
 * esto arregla es que YA NO HAGA FALTA acordarse de buscarlo en 6+
 * archivos cuando haya que actualizarlo.
 *
 * 23 dic 2026 -- migración de retiro de modelos OpenAI (gpt-4o/gpt-4o-mini
 * se apagan 14/01/2027, confirmado contra platform.openai.com/docs/deprecations):
 * OPENAI_CHAT pasa de 'gpt-4o-mini' a 'gpt-6-luna' (reemplazo oficial sugerido
 * por OpenAI para ambos). OPENAI_CHAT_POWERFUL ('gpt-6.1-terra') es una
 * entrada NUEVA -- antes no existía un tier "potente" de OpenAI en este
 * catálogo, era solo 'gpt-4o' hardcodeado suelto en 2 archivos (interviewCoach.js
 * vía aiRouter.js, UniversalRouter.js) que quedaron FUERA de este PR a propósito
 * (ver conversación: alcance acotado a la cascada principal de ventas/WhatsApp).
 * OPENAI_CHAT_REASONING ('gpt-6.2-sol') es la opción configurable para más
 * razonamiento que pidió el dueño -- no tiene caller propio todavía, queda
 * declarada acá para cuando modelResolver.js (Tarea 2) la necesite.
 */

const MODELS = {
    // Anthropic
    CLAUDE: 'claude-sonnet-5',
    CLAUDE_FAST: 'claude-haiku-4-5',

    // OpenAI -- gpt-4o/gpt-4o-mini se retiran 14/01/2027.
    OPENAI_CHAT: 'gpt-6-luna',
    OPENAI_CHAT_POWERFUL: 'gpt-6.1-terra',
    OPENAI_CHAT_REASONING: 'gpt-6.2-sol',
    OPENAI_EMBEDDING: 'text-embedding-3-small',
    // whisper-1 se retira 26/02/2027. Sin caller propio hoy (el único uso real
    // de transcripción, webhooks-multi.js, pasa a Deepgram -- ver DEEPGRAM_STT
    // abajo); se deja declarado por si hace falta un caller de transcripción
    // directo a OpenAI más adelante.
    OPENAI_TRANSCRIBE: 'gpt-4o-mini-transcribe',

    // DeepSeek (API compatible con el formato de OpenAI)
    DEEPSEEK: 'deepseek-chat',

    // Google Gemini
    GEMINI: 'gemini-3.5-flash',

    // MiniMax -- dos nombres distintos a propósito:
    // MINIMAX es el nombre interno/de retorno que usa el resto del
    // proyecto (logging, pricing, providerMap); MINIMAX_API_MODEL es el
    // valor real que espera el parámetro `model` de la API de MiniMax
    // (sin el prefijo 'minimax-').
    MINIMAX: 'minimax-abab6.5s-chat',
    MINIMAX_API_MODEL: 'abab6.5s-chat',

    // OpenRouter -- 10 dic 2026, red de contención FINAL (ver comentario
    // junto a OPENROUTER_KEY en alexBrain.js). 'openrouter/auto' es el
    // router propio de OpenRouter: elige el modelo disponible entre los
    // que ofrece (Claude, GPT, Gemini, Llama, etc.) en vez de que acá se
    // hardcodee uno puntual -- es, literalmente, "configurar el router
    // para que busque ahí".
    OPENROUTER: 'openrouter/auto',

    // Deepgram -- 23 dic 2026, reemplaza tts-1/gpt-4o-mini-tts (se apagan
    // 06/01/2027) y whisper-1 (26/02/2027). Mismo precio que tts-1
    // ($15/1M caracteres) pero sin fecha de apagado ni reescritura a
    // websocket (gpt-realtime-2.1-mini, el reemplazo oficial de OpenAI
    // para TTS, NO soporta el endpoint REST /v1/audio/speech -- confirmado
    // contra developers.openai.com/docs/guides/text-to-speech, "isn't a
    // supported model for /v1/audio/speech" -- exigiría reescribir a la
    // Realtime API por websocket en 4 archivos). DEEPGRAM_STT sube de
    // nova-2 (ya en uso en adapters/deepgram.js) a nova-3, más barato.
    DEEPGRAM_TTS: 'aura-2',
    DEEPGRAM_STT: 'nova-3'
};

/**
 * Mapeo de voces OpenAI -> Deepgram Aura-2, por género/tono similar
 * (ver developers.deepgram.com/docs/tts-models). Existe para que el campo
 * `voice`/`botConfig.voice` que cada tenant ya tiene guardado en Supabase
 * ('onyx', 'nova', etc.) siga funcionando sin pedirle a nadie que re-elija
 * voz ni tocar la UI de selección de voz -- el tenant nunca se entera de
 * que el proveedor cambió por debajo.
 */
const OPENAI_TO_DEEPGRAM_VOICE = {
    onyx: 'aura-2-zeus-en',      // masculina, grave, confiable
    nova: 'aura-2-thalia-en',    // femenina, enérgica, segura (voz más usada)
    shimmer: 'aura-2-hera-en',   // femenina, suave, profesional
    echo: 'aura-2-orion-en',     // masculina, cálida, calma
    fable: 'aura-2-draco-en',    // masculina, narrativa (en-gb, como el original)
    alloy: 'aura-2-arcas-en',    // neutra/natural
    ash: 'aura-2-apollo-en',     // masculina, segura, casual
    sage: 'aura-2-athena-en',    // femenina, calma, profesional/madura
    coral: 'aura-2-phoebe-en',   // femenina, cálida, casual
    // 23 dic 2026: 'cedar' no estaba en este mapeo -- lo usa la "voz de
    // Jarbi" (ownerAssistantService.js), pedida explícitamente grave/cálida
    // tipo Jarvis. Reusa el mismo target que 'onyx' (grave/confiable).
    cedar: 'aura-2-zeus-en'
};
const DEFAULT_DEEPGRAM_VOICE = OPENAI_TO_DEEPGRAM_VOICE.onyx;

/**
 * 25 dic 2026: la voz nueva (Deepgram) se termina de implementar en
 * paralelo, pero el lanzamiento del 30/12 NO depende de que
 * DEEPGRAM_API_KEY esté configurada en producción -- hoy no hay clientes
 * usando llamadas de voz. Apagado por defecto: mientras esté en `false`,
 * los 8 call sites de voz siguen con tts-1/whisper-1/gpt-4o-mini-tts
 * (el comportamiento de ANTES de esta migración) -- esos modelos no se
 * retiran hasta el 06/01 y 26/02/2027, después del 30/12, así que es
 * seguro dejarlos como default hasta validar Deepgram con tranquilidad.
 * Prender con DEEPGRAM_VOICE_ENABLED=true cuando esté lista la key y se
 * haya probado.
 */
const DEEPGRAM_VOICE_ENABLED = process.env.DEEPGRAM_VOICE_ENABLED === 'true';

/**
 * Listas de fallback reusables -- mismo patrón "Claude primero, OpenAI de
 * respaldo [, DeepSeek como tercero]" que estaba duplicado a mano en 7+
 * archivos antes de llmProviderCaller.js (ver ese archivo para el
 * orquestador real). Importar estas listas en vez de escribir el array
 * de nuevo en cada archivo. OpenRouter cierra las dos listas -- si Claude
 * Y OpenAI (y DeepSeek) fallan, es la única red de contención con
 * facturación separada de las de arriba.
 */
const FALLBACK_CHAINS = {
    CLAUDE_THEN_OPENAI: [MODELS.CLAUDE, MODELS.OPENAI_CHAT, MODELS.OPENROUTER],
    CLAUDE_THEN_OPENAI_THEN_DEEPSEEK: [MODELS.CLAUDE, MODELS.OPENAI_CHAT, MODELS.DEEPSEEK, MODELS.OPENROUTER]
};

/**
 * Orden de prioridad de la cascada principal de chat (ver
 * alexBrain.js's selectModel()). Gemini queda último entre los 4
 * proveedores directos a propósito -- su historial real es de key
 * inválida persistente, no caídas transitorias. OpenRouter va al final de
 * todos -- solo se usa si los 4 proveedores directos fallan a la vez.
 */
const CHAT_CASCADE_PRIORITY = ['deepseek', 'openai', 'minimax', 'gemini', 'openrouter'];

/**
 * Costo estimado por 1K tokens (USD, un solo número, sin separar
 * input/output) -- usado por alexBrain.js's selectModel() para el cálculo
 * rápido de `estimatedCost` por request. Para el costo REAL registrado en
 * ai_usage_logs (con input/output separados) ver aiCostTracker.js.
 */
const QUICK_COST_PER_1K = {
    [MODELS.GEMINI]: 0.000075,
    [MODELS.MINIMAX]: 0.00010,
    [MODELS.DEEPSEEK]: 0.00014,
    // 23 dic 2026: gpt-6-luna cuesta $0.10/1M input (antes gpt-4o-mini,
    // $0.15/1M) -- mismo criterio que el valor viejo: precio de INPUT
    // por 1M, dividido 1000.
    [MODELS.OPENAI_CHAT]: 0.0001,
    // 'openrouter/auto' no tiene costo fijo (depende de qué modelo elija
    // su router) -- se usa un estimado conservador, similar a gpt-6-luna,
    // solo para el budget check de selectModel(); el costo REAL registrado
    // en ai_usage_logs via trackAIUsage() no depende de este número.
    [MODELS.OPENROUTER]: 0.0003
};

module.exports = { MODELS, FALLBACK_CHAINS, CHAT_CASCADE_PRIORITY, QUICK_COST_PER_1K, OPENAI_TO_DEEPGRAM_VOICE, DEFAULT_DEEPGRAM_VOICE, DEEPGRAM_VOICE_ENABLED };
