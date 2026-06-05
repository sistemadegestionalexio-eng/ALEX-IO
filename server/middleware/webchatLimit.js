const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const webchatLimit = async (req, res, next) => {
    // The webchat widget will send the tenantId in the body or header
    const tenantId = req.body.tenant_id || req.headers['x-tenant-id'];

    if (!tenantId) {
        return res.status(400).json({ error: 'Falta tenant_id en la petición del WebChat' });
    }

    try {
        const client = supabaseAdmin || supabase;
        const { data: user, error } = await client
            .from('users')
            .select('webchat_enabled')
            .eq('id', tenantId)
            .single();

        if (error || !user) {
            return res.status(404).json({ error: 'Tenant no encontrado' });
        }

        if (user.webchat_enabled !== true) {
            return res.status(403).json({ 
                error: 'WebChat No Activo',
                message: 'Este tenant no tiene la suscripción activa al módulo de WebChat B2B.'
            });
        }

        // Attach tenantId to req for downstream usage
        if (!req.tenant) req.tenant = {};
        req.tenant.id = tenantId;

        next();
    } catch (err) {
        console.error('WebChat Limit Middleware Error:', err);
        return res.status(500).json({ error: 'Error interno validando WebChat' });
    }
};

module.exports = { webchatLimit };
