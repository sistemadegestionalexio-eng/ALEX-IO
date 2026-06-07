/**
 * envValidator.js
 * FASE 0: Asegura que el servidor no arranque en producción si faltan variables críticas.
 */

function validateEnv() {
    const isProd = process.env.NODE_ENV === 'production';

    const requiredKeys = [
        'SUPABASE_URL',
        'JWT_SECRET',
        'WHATSAPP_WEBHOOK_VERIFY_TOKEN'
    ];

    if (isProd) {
        requiredKeys.push('ALLOWED_ORIGINS');
        requiredKeys.push('SUPABASE_SERVICE_ROLE_KEY');
    }

    const recommendedKeys = [
        'ADMIN_HEALTH_TOKEN',
        'REDIS_URL',
        'META_TOKEN_SECRET',
        'SUPERADMIN_EMAILS'
    ];

    const missing = [];
    const missingRecommended = [];

    for (const key of recommendedKeys) {
        if (isProd && (!process.env[key] || process.env[key].trim() === '')) {
            missingRecommended.push(key);
        }
    }

    for (const key of requiredKeys) {
        if (!process.env[key] || process.env[key].trim() === '') {
            missing.push(key);
        }
    }

    // At least one AI provider required in production
    const hasAiProvider = Boolean(
        (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim() ||
        (process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || process.env.GOOGLE_API_KEY || '').trim() ||
        (process.env.DEEPSEEK_API_KEY || '').trim()
    );

    if (isProd && !hasAiProvider) {
        missing.push('OPENAI_API_KEY or GEMINI_API_KEY or DEEPSEEK_API_KEY (at least one required)');
    }

    if (missing.length > 0) {
        console.error('===========================================================');
        console.error('🚨 BOOT FAILURE: Faltan variables de entorno críticas.');
        console.error('El servidor no puede arrancar de forma segura (Phase 0 Hardening).');
        console.error('Agrega las siguientes variables en tu entorno/Render:');
        missing.forEach(m => console.error(`  - ${m}`));
        console.error('===========================================================');
        process.exit(1);
    }

    if (missingRecommended.length > 0) {
        console.warn('===========================================================');
        console.warn('⚠️ BOOT WARNING: Faltan variables de entorno recomendadas.');
        missingRecommended.forEach(m => console.warn(`  - ${m}`));
        console.warn('===========================================================');
    }

    console.log('✅ [BOOT VALIDATION] Variables críticas verificadas con éxito.');
}

module.exports = { validateEnv };
