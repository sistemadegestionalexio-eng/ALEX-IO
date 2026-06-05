const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const campaignLimit = async (req, res, next) => {
    const tenantId = req.tenant?.id;
    const userId = req.user?.id; // Assuming auth middleware sets req.user

    if (!tenantId) {
        return res.status(401).json({ error: 'No tenant ID found in request' });
    }

    try {
        // Obtenemos recipients_count del body (ej: array de contactos o numero)
        let recipientsCount = 0;
        if (req.body.contacts && Array.isArray(req.body.contacts)) {
            recipientsCount = req.body.contacts.length;
        } else if (req.body.recipients_count) {
            recipientsCount = parseInt(req.body.recipients_count);
        }

        if (recipientsCount <= 0) {
            return res.status(400).json({ error: 'No recipients specified' });
        }

        // Consultar el balance del usuario asociado al tenant
        // Si usamos supabaseAdmin podemos buscar al usuario directamente
        // Si la tabla users tiene tenant_id como foránea, buscamos por tenant_id
        const client = supabaseAdmin || supabase;
        const { data: user, error } = await client
            .from('users')
            .select('id, campaign_credits_balance')
            .eq('id', tenantId) // Assuming tenant_id in JWT is the user.id
            .single();

        if (error || !user) {
            return res.status(404).json({ error: 'User not found or no balance available' });
        }

        const balance = user.campaign_credits_balance || 0;

        if (balance < recipientsCount) {
            return res.status(402).json({ 
                error: 'Saldo insuficiente',
                message: `Necesitas ${recipientsCount} créditos, pero solo tienes ${balance}. Por favor compra más créditos.`,
                code: 'INSUFFICIENT_CAMPAIGN_CREDITS'
            });
        }

        // We attach the user to request so the route handler can deduct credits after success
        req.campaignUser = user;
        req.campaignCost = recipientsCount;

        next();
    } catch (err) {
        console.error('Campaign Limit Middleware Error:', err);
        return res.status(500).json({ error: 'Error checking campaign limits' });
    }
};

module.exports = { campaignLimit };
