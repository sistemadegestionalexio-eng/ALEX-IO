/**
 * instanceLoader.js
 * Specialized service to load bot instance configurations from Supabase.
 * Handles decryption of sensitive credentials.
 */

const { supabase, isSupabaseEnabled } = require('./supabaseClient');
const { decrypt } = require('../utils/encryptionHelper');
const { logError } = require('../utils/logger');

/**
 * Loads the configuration for a specific bot instance.
 * @param {string} instanceId 
 * @returns {Promise<Object|null>}
 */
const loadInstanceConfig = async (instanceId, tenantIdHint = null) => {
    if (!instanceId) return null;

    try {
        if (!isSupabaseEnabled) {
            console.warn(`[InstanceLoader] Supabase disabled, cannot load config for ${instanceId}`);
            return null;
        }

        const { data, error } = await supabase
            .from('whatsapp_sessions')
            .select('*')
            .eq('instance_id', instanceId)
            .single();

        let sessionData = data;
        if (error || !sessionData) {
            if (error?.code !== 'PGRST116' && !instanceId.startsWith('multi_') && !instanceId.startsWith('web_')) {
                logError(`[InstanceLoader] Error loading instance ${instanceId}:`, error?.message);
            }
            sessionData = {
                instance_id: instanceId,
                tenant_id: tenantIdHint || 'tenant_superadmin',
                company_name: 'ALEX IO',
                status: 'active',
                provider: 'web'
            };
        }

        // Base configuration (Connection info)
        const config = {
            instanceId: sessionData.instance_id,
            tenantId: sessionData.tenant_id,
            companyName: sessionData.company_name,
            ownerEmail: sessionData.owner_email,
            provider: sessionData.provider || 'baileys',
            status: sessionData.status,
            credentials: {},
            personality: {} // New: behavior/sales info
        };

        // Load personality from bot_configs AND bots table
        let botDataQ = supabase.from('bot_configs').select('*');
        const isMultiOrChannel = instanceId.startsWith('multi_') || instanceId.startsWith('discord_') || instanceId.startsWith('telegram_') || instanceId === 'global-alexio' || instanceId === 'global';
        if (tenantIdHint && isMultiOrChannel) {
            botDataQ = botDataQ.eq('tenant_id', tenantIdHint);
        } else {
            botDataQ = botDataQ.eq('instance_id', instanceId);
        }
        const { data: botData } = await botDataQ.maybeSingle();

        // Also check bots table directly for the prompt field and credentials
        let botRecordQ = supabase.from('bots').select('prompt, name, industry, objective, telegram_bot_token');
        if (tenantIdHint && isMultiOrChannel) {
            botRecordQ = botRecordQ.eq('tenant_id', tenantIdHint).eq('status', 'active').order('created_at', { ascending: false }).limit(1);
        } else {
            botRecordQ = botRecordQ.eq('id', instanceId);
        }
        const { data: botRecordResult } = await botRecordQ.maybeSingle();
        const botRecord = Array.isArray(botRecordResult) ? botRecordResult[0] : botRecordResult;

        if (botRecord && botRecord.telegram_bot_token) {
            config.credentials.telegram_bot_token = botRecord.telegram_bot_token === 'use_global' ? process.env.TELEGRAM_BOT_TOKEN : botRecord.telegram_bot_token;
        }

        // Cross-prompting fix: customPrompt at TOP LEVEL config for easy access
        // Priority: bot_configs.custom_prompt > bots.prompt > whatsapp_sessions.custom_prompt > null
        // BUG REAL encontrado el 13 julio 2026: acá decía `botData?.system_prompt`,
        // pero absolutamente todos los inserts/updates a bot_configs (wizard,
        // leadsAndBroadcast.js, metaOAuth.js, etc.) escriben la columna
        // `custom_prompt` -- `system_prompt` nunca tuvo el dato. Resultado:
        // TODO bot creado por el wizard caía siempre en el modo demo de ALEX IO,
        // sin importar qué prompt real hubiera generado el dueño.
        //
        // Se agregó `sessionData.custom_prompt` como tercera opción: antes de
        // la migración 20, el INSERT a `bot_configs` fallaba completo (le
        // faltaban columnas), pero el insert a `whatsapp_sessions` sí tenía
        // esa columna desde antes y SÍ guardaba el prompt real -- bots
        // creados antes del fix (ej. "Los Arcos") tienen su prompt real acá,
        // no en bot_configs. Sin este fallback seguirían mostrando el prompt
        // de demo hasta que alguien recree manualmente su bot_configs.
        config.customPrompt = botData?.custom_prompt || botRecord?.prompt || sessionData?.custom_prompt || null;
        config.prompt       = config.customPrompt;

        if (botData) {
            config.personality = {
                botName:               botData.bot_name || botRecord?.name || sessionData.company_name,
                systemPrompt:          config.customPrompt,
                constitution:          botData.constitution,
                conversationStructure: botData.conversation_structure,
                conversionGoal:        botData.conversion_goal,
                ctaLink:               botData.cta_link,
                demoMode:              botData.demo_mode
            };
            config.hotLeadCriteria = botData.hot_lead_criteria || null;
        } else if (botRecord) {
            config.personality = {
                botName:      botRecord.name || sessionData.company_name || 'Asistente',
                systemPrompt: config.customPrompt,
                demoMode:     false
            };
            config.hotLeadCriteria = null;
        } else {
            // No bot config found — will use ALEX IO demo mode in alexBrain
            config.personality = {
                botName:      sessionData.company_name || 'Asistente',
                systemPrompt: null,
                demoMode:     false
            };
            config.hotLeadCriteria = null;
        }

        // Decrypt credentials
        if (sessionData.credentials_encrypted) {
            try {
                if (typeof sessionData.credentials_encrypted === 'string') {
                    // Modern V5 format: One encrypted JSON string
                    const decrypted = JSON.parse(decrypt(sessionData.credentials_encrypted));
                    config.credentials = { ...config.credentials, ...decrypted };
                } else if (typeof sessionData.credentials_encrypted === 'object') {
                    // Legacy/Alternative format: Individual encrypted fields
                    for (const [key, value] of Object.entries(sessionData.credentials_encrypted)) {
                        config.credentials[key] = decrypt(value);
                    }
                }
            } catch (e) {
                logError(`[InstanceLoader] Decryption failed for ${instanceId}:`, e.message);
            }
        }

        // YCloud BYO (12 dic 2026): `ycloud_mode` vive en la fila, no en el
        // blob cifrado, para poder filtrar por él en SQL (ver
        // sql/87_YCLOUD_BYO_MODE.sql y routes/ycloudWebhook.js). Se inyecta
        // acá para que adapterFactory decida fail-closed sin clave global.
        if (sessionData.ycloud_mode) {
            config.credentials.ycloudMode = sessionData.ycloud_mode;
        }

        if (sessionData.meta_access_token && !config.credentials.metaAccessToken) {
            const metaAccessToken = decrypt(sessionData.meta_access_token);
            config.credentials.metaAccessToken = metaAccessToken;
            config.credentials.pageAccessToken = config.credentials.pageAccessToken || metaAccessToken;
            config.credentials.accessToken = config.credentials.accessToken || metaAccessToken;
        }

        if (sessionData.external_mapping_key) {
            if (config.provider === 'instagram') {
                config.credentials.instagramBusinessAccountId = config.credentials.instagramBusinessAccountId || sessionData.external_mapping_key;
            } else if (config.provider === 'messenger' || config.provider === 'facebook') {
                config.credentials.pageId = config.credentials.pageId || sessionData.external_mapping_key;
            }
        }

        return config;
    } catch (err) {
        logError(`[InstanceLoader] Critical failure loading ${instanceId}:`, err.message);
        return null;
    }
};

module.exports = { loadInstanceConfig };
