/**
 * server/routes/superadmin/engineApiKeysRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento.
 *
 * API Motor (Puentes Globales) -- gestión de API keys, Etapa 3.
 * Puentes Globales no tiene login en el dashboard (server-to-server puro,
 * ver routes/engineApi.js) -- estas 3 rutas son la única forma real de
 * generar/rotar/revocar sus claves, operadas por el equipo de ALEX IO.
 * Hasta 2 claves ACTIVAS por tenant (mismo criterio ya documentado en
 * sql/63_ENGINE_API_SCHEMA.sql): se crea la nueva, se deja viva la vieja
 * un tiempo para que el caller rote sin downtime, y recién ahí se revoca.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, logAdminAction } = require('./_shared');
const { generateApiKey } = require('../../utils/engineApiKeyHelper');

const MAX_ACTIVE_ENGINE_KEYS_PER_TENANT = 2;

// POST /api/superadmin/engine-api-keys -- genera una clave real nueva.
// El valor en texto plano SOLO se devuelve en esta respuesta -- no se
// guarda en ningún lado, no se puede volver a mostrar después.
router.post('/engine-api-keys', async (req, res) => {
    const { tenantId, label } = req.body || {};
    if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });

    try {
        const { data: tenant } = await db.from('users').select('id').eq('id', tenantId).maybeSingle();
        if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

        const { count: activeCount, error: countErr } = await db
            .from('engine_api_keys')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', tenantId)
            .eq('active', true);
        if (countErr) throw countErr;

        if ((activeCount || 0) >= MAX_ACTIVE_ENGINE_KEYS_PER_TENANT) {
            return res.status(409).json({
                error: `Este tenant ya tiene ${MAX_ACTIVE_ENGINE_KEYS_PER_TENANT} claves activas -- revocá una antes de generar otra.`,
                code: 'MAX_ACTIVE_KEYS_REACHED'
            });
        }

        const { plainKey, keyHash, keyPrefix } = generateApiKey();
        const { data: created, error } = await db.from('engine_api_keys').insert({
            tenant_id: tenantId, key_hash: keyHash, key_prefix: keyPrefix,
            label: label || null, active: true
        }).select('id, key_prefix, label, active, created_at').single();
        if (error) throw error;

        console.log(`🔑 [SUPERADMIN] Nueva API key del motor generada para tenant ${tenantId} por ${req.tenant.email}`);
        await logAdminAction(req, 'create_engine_api_key', tenantId, { key_id: created.id, label });

        // plainKey viaja UNA sola vez, acá -- nunca se vuelve a poder leer.
        res.status(201).json({ ...created, plain_key: plainKey });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// GET /api/superadmin/engine-api-keys/:tenantId -- lista las claves de un
// tenant (nunca el hash ni el valor en texto plano).
router.get('/engine-api-keys/:tenantId', async (req, res) => {
    try {
        const { data, error } = await db
            .from('engine_api_keys')
            .select('id, key_prefix, label, active, created_at, last_used_at')
            .eq('tenant_id', req.params.tenantId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ keys: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// PATCH /api/superadmin/engine-api-keys/:id -- revocar/reactivar.
router.patch('/engine-api-keys/:id', async (req, res) => {
    const { active } = req.body || {};
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active (boolean) requerido' });

    try {
        const { data: key, error: keyErr } = await db.from('engine_api_keys').select('id, tenant_id, active').eq('id', req.params.id).maybeSingle();
        if (keyErr) throw keyErr;
        if (!key) return res.status(404).json({ error: 'Clave no encontrada' });

        if (active && !key.active) {
            const { count: activeCount, error: countErr } = await db
                .from('engine_api_keys')
                .select('id', { count: 'exact', head: true })
                .eq('tenant_id', key.tenant_id)
                .eq('active', true);
            if (countErr) throw countErr;
            if ((activeCount || 0) >= MAX_ACTIVE_ENGINE_KEYS_PER_TENANT) {
                return res.status(409).json({
                    error: `Este tenant ya tiene ${MAX_ACTIVE_ENGINE_KEYS_PER_TENANT} claves activas -- revocá una antes de reactivar esta.`,
                    code: 'MAX_ACTIVE_KEYS_REACHED'
                });
            }
        }

        const { data: updated, error } = await db.from('engine_api_keys')
            .update({ active })
            .eq('id', req.params.id)
            .select('id, key_prefix, label, active')
            .single();
        if (error) throw error;

        console.log(`🔑 [SUPERADMIN] API key del motor ${req.params.id} -> active=${active} por ${req.tenant.email}`);
        await logAdminAction(req, 'toggle_engine_api_key', key.tenant_id, { key_id: req.params.id, active });

        res.json(updated);
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;
