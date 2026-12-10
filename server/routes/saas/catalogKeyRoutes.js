/**
 * server/routes/saas/catalogKeyRoutes.js
 *
 * Guardado de la clave "catalog" de VibeCloud por tenant (ver
 * services/vibecloudCatalogClient.js para el storage real y el cliente
 * HTTP). Sin UI en el panel todavía -- se carga con estos 3 endpoints
 * directo (Postman/superadmin) hasta que se decida la pantalla.
 */
const express = require('express');
const router = express.Router();
const {
    getCatalogApiKey,
    saveCatalogApiKey,
    deleteCatalogApiKey
} = require('../../services/vibecloudCatalogClient');

router.get('/catalog-key', async (req, res) => {
    try {
        const apiKey = await getCatalogApiKey(req.tenant.id);
        // Nunca se devuelve la clave real, solo si hay una configurada --
        // mismo criterio que channelCredentialsRoutes.js con los secretos.
        res.json({ connected: !!apiKey });
    } catch (err) {
        console.error('[CATALOG-KEY] Error al leer:', err.message);
        res.status(500).json({ error: 'Error al consultar la clave del catálogo' });
    }
});

router.post('/catalog-key', async (req, res) => {
    try {
        const apiKey = String(req.body?.apiKey || '').trim();
        if (!apiKey) return res.status(400).json({ error: 'apiKey es requerida' });

        await saveCatalogApiKey(req.tenant.id, apiKey);
        res.json({ success: true });
    } catch (err) {
        console.error('[CATALOG-KEY] Error al guardar:', err.message);
        res.status(500).json({ error: 'Error al guardar la clave del catálogo' });
    }
});

router.delete('/catalog-key', async (req, res) => {
    try {
        await deleteCatalogApiKey(req.tenant.id);
        res.json({ success: true });
    } catch (err) {
        console.error('[CATALOG-KEY] Error al borrar:', err.message);
        res.status(500).json({ error: 'Error al borrar la clave del catálogo' });
    }
});

module.exports = router;
