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
 */

const MODELS = {
    // Anthropic
    CLAUDE: 'claude-sonnet-5',
    CLAUDE_FAST: 'claude-haiku-4-5',

    // OpenAI
    OPENAI_CHAT: 'gpt-4o-mini',
    OPENAI_EMBEDDING: 'text-embedding-3-small',
    OPENAI_WHISPER: 'whisper-1',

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
    OPENROUTER: 'openrouter/auto'
};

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
    [MODELS.OPENAI_CHAT]: 0.00015,
    // 'openrouter/auto' no tiene costo fijo (depende de qué modelo elija
    // su router) -- se usa un estimado conservador, similar a gpt-4o-mini,
    // solo para el budget check de selectModel(); el costo REAL registrado
    // en ai_usage_logs via trackAIUsage() no depende de este número.
    [MODELS.OPENROUTER]: 0.0003
};

module.exports = { MODELS, FALLBACK_CHAINS, CHAT_CASCADE_PRIORITY, QUICK_COST_PER_1K };
