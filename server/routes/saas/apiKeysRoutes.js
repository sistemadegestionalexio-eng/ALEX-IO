/**
 * server/routes/saas/apiKeysRoutes.js
 *
 * Autogestión de API keys de CUENTA COMPLETA por tenant (ver
 * utils/tenantApiKeyHelper.js, sql/74_TENANT_API_KEYS.sql,
 * middleware/auth.js). Pensado para que el propio tenant le dé esta
 * clave a un agente externo (ej. su propio Claude) para operar su cuenta
 * completa -- mismo alcance que su sesión normal (bots, campañas, leads,
 * call center, etc.) -- sin compartir su contraseña/sesión.
 *
 * Por el mismo motivo (alcance total de la cuenta), solo el DUEÑO real
 * del tenant puede crear/listar/revocar (requireTenantOwner) -- nunca un
 * miembro de equipo invitado, y nunca otra API key (una API key no puede
 * generar más API keys, misma higiene que Stripe/OpenAI/AWS).
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const { requireTenantOwner } = require('../../middleware/auth');
const { generateApiKey } = require('../../utils/tenantApiKeyHelper');

const MAX_ACTIVE_KEYS = 5;

// 5 nov 2026 (auditoría Codex, hallazgo alto confirmado): requireTenantOwner
// solo bloquea miembros de equipo (isTeamMember), nunca viaApiKey -- una API
// key de cuenta completa (mismo alcance que la sesión del dueño) podía
// llamar estas 3 rutas y crear/listar/revocar OTRAS API keys, violando el
// contrato explícito de arriba ("una API key no puede generar más API
// keys"). Esto permitía persistencia: revocar la key filtrada original no
// revocaba las que esa misma key ya había creado.
function blockApiKeyAccess(req, res, next) {
    if (req.tenant?.viaApiKey) {
        return res.status(403).json({
            error: 'Una API key no puede administrar otras API keys. Iniciá sesión con tu cuenta para esto.',
            code: 'API_KEY_MANAGEMENT_FORBIDDEN'
        });
    }
    next();
}

router.get('/api-keys', requireTenantOwner, blockApiKeyAccess, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('tenant_api_keys')
            .select('id, key_prefix, label, active, created_at, last_used_at')
            .eq('tenant_id', req.tenant.id)
            .order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ keys: data || [] });
    } catch (err) {
        console.error('[ApiKeys] Error listando:', err.message);
        res.status(500).json({ error: 'No se pudieron listar las API keys.' });
    }
});

router.post('/api-keys', requireTenantOwner, blockApiKeyAccess, async (req, res) => {
    try {
        const label = typeof req.body?.label === 'string' ? req.body.label.slice(0, 100) : null;

        const { count, error: countErr } = await supabase
            .from('tenant_api_keys')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', req.tenant.id)
            .eq('active', true);
        if (countErr) throw countErr;
        if ((count || 0) >= MAX_ACTIVE_KEYS) {
            return res.status(400).json({ error: `Máximo ${MAX_ACTIVE_KEYS} API keys activas por cuenta. Revocá una antes de crear otra.` });
        }

        const { plainKey, keyHash, keyPrefix } = generateApiKey();
        const { data, error } = await supabase
            .from('tenant_api_keys')
            .insert({ tenant_id: req.tenant.id, key_hash: keyHash, key_prefix: keyPrefix, label })
            .select('id, key_prefix, label, created_at')
            .single();
        if (error) throw error;

        // Única vez que la clave real se muestra -- a partir de acá solo
        // existe su hash, no se puede volver a consultar (mismo criterio
        // que engine_api_keys / Stripe / OpenAI).
        res.json({ id: data.id, apiKey: plainKey, keyPrefix: data.key_prefix, label: data.label, createdAt: data.created_at });
    } catch (err) {
        console.error('[ApiKeys] Error generando:', err.message);
        res.status(500).json({ error: 'No se pudo generar la API key.' });
    }
});

router.delete('/api-keys/:id', requireTenantOwner, blockApiKeyAccess, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('tenant_api_keys')
            .update({ active: false })
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id)
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) {
            return res.status(404).json({ error: 'API key no encontrada.' });
        }
        res.json({ revoked: true });
    } catch (err) {
        console.error('[ApiKeys] Error revocando:', err.message);
        res.status(500).json({ error: 'No se pudo revocar la API key.' });
    }
});

module.exports = router;
