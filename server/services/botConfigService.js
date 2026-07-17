/**
 * server/services/botConfigService.js
 *
 * 17 julio 2026 (Fase B del rediseño del wizard de prompts, CLAUDE.md
 * sección 52/53): helper que aplica un prompt nuevo a las 3 tablas donde
 * vive `custom_prompt` (whatsapp_sessions, bot_configs, bots) + el cache
 * en memoria de sesiones live (clientConfigs) -- exactamente el mismo
 * patrón que ya usa `PUT /api/saas/bots/:id`
 * (server/routes/leadsAndBroadcast.js:207-395), reproducido acá a
 * propósito en vez de refactorizar ese endpoint para que llame a este
 * helper. Ese endpoint tiene historial de bugs de aislamiento de tenant
 * ya parcheados en capas (CLAUDE.md sección 2sexies) -- tocarlo de nuevo
 * para esta tarea es más riesgo del que vale. Si el shape de esas 3
 * tablas cambia en `leadsAndBroadcast.js`, actualizar también acá.
 */

const { supabaseAdmin: supabase } = require('./supabaseClient');

/**
 * Escribe un prompt nuevo en whatsapp_sessions, bot_configs y bots, y
 * sincroniza el cache en memoria (clientConfigs) para que el bot responda
 * con el prompt nuevo sin esperar un restart.
 * @param {string} instanceId
 * @param {string} tenantId
 * @param {string} newPrompt
 * @returns {Promise<{ok: boolean, errors: string[]}>}
 */
async function applyPromptToBotTables(instanceId, tenantId, newPrompt) {
    const errors = [];

    // 1. whatsapp_sessions (con retry de schema-drift, mismo patrón que PUT /bots/:id)
    let sessionPayload = { custom_prompt: newPrompt };
    let sessionAttempt = 0;
    while (Object.keys(sessionPayload).length > 0 && sessionAttempt < 3) {
        const { error } = await supabase
            .from('whatsapp_sessions')
            .update(sessionPayload)
            .eq('instance_id', instanceId)
            .eq('tenant_id', tenantId);

        if (!error) break;

        const missingCol = error.message?.match(/column "([^"]+)" of relation "whatsapp_sessions" does not exist/i)?.[1] ||
            error.message?.match(/Could not find the '([^']+)' column/i)?.[1];

        if (missingCol && sessionPayload[missingCol] !== undefined) {
            delete sessionPayload[missingCol];
            sessionAttempt++;
        } else {
            errors.push(`whatsapp_sessions: ${error.message}`);
            break;
        }
    }

    // 2. bot_configs (best-effort, con el mismo retry)
    let configPayload = { custom_prompt: newPrompt };
    let configAttempt = 0;
    while (Object.keys(configPayload).length > 0 && configAttempt < 5) {
        const { error } = await supabase
            .from('bot_configs')
            .update(configPayload)
            .eq('instance_id', instanceId);

        if (!error) break;

        const missingCol = error.message?.match(/Could not find the '([^']+)' column/i)?.[1];
        if (missingCol && configPayload[missingCol] !== undefined) {
            delete configPayload[missingCol];
            configAttempt++;
        } else {
            errors.push(`bot_configs: ${error.message}`);
            break;
        }
    }

    // 3. bots (best-effort, vía el bridge bot_configs.bot_id -> bots.id)
    try {
        const { data: bridgeConfig } = await supabase
            .from('bot_configs')
            .select('bot_id')
            .eq('instance_id', instanceId)
            .maybeSingle();

        if (bridgeConfig?.bot_id) {
            const { error } = await supabase
                .from('bots')
                .update({ prompt: newPrompt })
                .eq('id', bridgeConfig.bot_id)
                .eq('tenant_id', tenantId);
            if (error) errors.push(`bots: ${error.message}`);
        }
    } catch (e) {
        errors.push(`bots: ${e.message}`);
    }

    // 4. Sync en memoria (SRE-style, mismo bloque que PUT /bots/:id)
    try {
        const whatsappSaas = require('./whatsappSaas');
        const clientConfigs = whatsappSaas?.clientConfigs;
        if (clientConfigs?.get) {
            const currentLive = clientConfigs.get(instanceId);
            if (currentLive) {
                clientConfigs.set(instanceId, { ...currentLive, customPrompt: newPrompt });
            }
        }
    } catch (e) {
        errors.push(`live sync: ${e.message}`);
    }

    return { ok: errors.length === 0, errors };
}

module.exports = { applyPromptToBotTables };
