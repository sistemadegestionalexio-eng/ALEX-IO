/**
 * server/routes/superadmin/supportTicketsRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, logAdminAction } = require('./_shared');

router.get('/support-tickets', async (req, res) => {
    try {
        const { status, limit = 50 } = req.query;
        let query = db.from('support_tickets')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(Number(limit));

        if (status) query = query.eq('status', status);

        const { data: tickets, error: ticketError } = await query;
        if (ticketError) {
            // Fallback in case table doesn't exist yet (to prevent crashes)
            if (ticketError.message.includes('relation') || ticketError.message.includes('does not exist')) {
                return res.json({ tickets: [] });
            }
            return res.status(500).json({ error: ticketError.message });
        }

        if (!tickets || tickets.length === 0) {
            return res.json({ tickets: [] });
        }

        const tenantIds = [...new Set(tickets.map(t => t.tenant_id).filter(Boolean))];
        const { data: users } = await db
            .from('users')
            .select('id, email, company_name')
            .in('id', tenantIds);

        const usersMap = {};
        if (users) {
            users.forEach(u => {
                usersMap[u.id] = u;
            });
        }

        const ticketsWithUsers = tickets.map(t => ({
            ...t,
            users: usersMap[t.tenant_id] || { email: 'Desconocido', company_name: 'Desconocido' }
        }));

        res.json({ tickets: ticketsWithUsers });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/support-tickets/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const { data, error } = await db.from('support_tickets')
            .update({ status, updated_at: new Date().toISOString() })
            .eq('id', id)
            .select()
            .single();
        if (error) return res.status(500).json({ error: safeError(error) });
        await logAdminAction(req, 'update_support_ticket', null, { ticketId: id, status });
        res.json({ ticket: data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
