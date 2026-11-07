const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { executeQuoteTool } = require('../services/quoteTools');
const { authenticateTenant } = require('../middleware/auth');

const MAX_QUOTE_ITEMS = 50;

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

/**
 * 7 nov 2026 (plan Wolf/Franqui, Fase 1): generate_quote/list_priced_services
 * ya existían como tools internas de la IA (quoteTools.js, 5 nov) pero sin
 * endpoint REST -- un agente externo con API key de tenant (Wolf) no podía
 * pedir una cotización real. Reusa executeQuoteTool() tal cual, misma
 * desambiguación y cálculo determinístico que ya tiene -- no reimplementa
 * nada. El PDF (_pdfBuffer, un Buffer) se manda en el JSON como base64,
 * nunca como el objeto Buffer crudo.
 */
router.get('/priced-services', authenticateTenant, async (req, res) => {
    try {
        const result = await executeQuoteTool('list_priced_services', {}, { tenantId: req.tenant.id });
        if (result.error) return res.status(400).json({ error: result.error });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/', authenticateTenant, async (req, res) => {
    try {
        const { items, client_name } = req.body || {};
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'items (array de { service_name, quantity }) es requerido' });
        }
        if (items.length > MAX_QUOTE_ITEMS) {
            return res.status(400).json({ error: `Máximo ${MAX_QUOTE_ITEMS} ítems por cotización.` });
        }

        const { data: user } = await supabase
            .from('users')
            .select('company_name')
            .eq('id', req.tenant.id)
            .maybeSingle();

        const result = await executeQuoteTool(
            'generate_quote',
            { items, client_name },
            { tenantId: req.tenant.id, companyName: user?.company_name || null, clientNameFallback: client_name || null },
        );

        if (result.error) return res.status(400).json({ error: result.error });

        const { _pdfBuffer, ...rest } = result;
        res.json({
            ...rest,
            pdf_base64: _pdfBuffer ? _pdfBuffer.toString('base64') : null,
        });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
