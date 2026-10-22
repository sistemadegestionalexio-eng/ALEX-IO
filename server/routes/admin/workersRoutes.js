// server/routes/admin/workersRoutes.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- CRUD de los workers (servidores de Render).
// Montado dentro de adminRoutes.js, que ya aplica authenticateTenant +
// requireRole('SUPERADMIN') + el chequeo de Supabase antes de delegar
// acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ==========================================
// WORKERS (RENDER SERVERS)
// ==========================================

router.get('/', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin.from('worker_capacity').select('*');
        if (error) throw error;
        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/', async (req, res) => {
    const { id, name, url, max_bots } = req.body;
    try {
        const { data, error } = await supabaseAdmin
            .from('workers')
            .insert([{ id, name, url, max_bots, status: 'active' }])
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/:id', async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    try {
        const { data, error } = await supabaseAdmin
            .from('workers')
            .update({ status })
            .eq('id', id)
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
