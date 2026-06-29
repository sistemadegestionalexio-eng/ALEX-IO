require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function run() {
    if (!supabaseAdmin) {
        console.error('Supabase admin client not initialized.');
        process.exit(1);
    }

    console.log('=== VERIFICACIÓN EXTRA: ACTIVIDAD SOSPECHOSA 10-JUN-2026 ===\n');

    // 1. SELECT id, name, tenant_id, created_at FROM bots WHERE created_at BETWEEN '2026-06-10 00:00:00' AND '2026-06-10 12:00:00' ORDER BY created_at ASC;
    console.log('--- Query 1: Bots creados el 10-Jun-2026 entre 00:00 y 12:00 UTC ---');
    const { data: bots, error: botsErr } = await supabaseAdmin
        .from('bots')
        .select('id, name, tenant_id, created_at')
        .gte('created_at', '2026-06-10T00:00:00.000Z')
        .lte('created_at', '2026-06-10T12:00:00.000Z')
        .order('created_at', { ascending: true });

    if (botsErr) console.error('Error querying bots:', botsErr.message);
    else console.log(JSON.stringify(bots, null, 2));

    // 2. SELECT COUNT(*) FROM users WHERE created_at BETWEEN '2026-06-10 00:00:00' AND '2026-06-10 12:00:00';
    console.log('\n--- Query 2: Usuarios (users) creados en el mismo rango ---');
    const { count: usersCount, error: usersErr } = await supabaseAdmin
        .from('users')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', '2026-06-10T00:00:00.000Z')
        .lte('created_at', '2026-06-10T12:00:00.000Z');

    if (usersErr) console.error('Error querying users count:', usersErr.message);
    else console.log('Users count:', usersCount);

    // 3. SELECT COUNT(*) FROM leads WHERE created_at BETWEEN '2026-06-10 00:00:00' AND '2026-06-10 12:00:00';
    console.log('\n--- Query 3: Leads creados en el mismo rango ---');
    const { count: leadsCount, error: leadsErr } = await supabaseAdmin
        .from('leads')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', '2026-06-10T00:00:00.000Z')
        .lte('created_at', '2026-06-10T12:00:00.000Z');

    if (leadsErr) console.error('Error querying leads count:', leadsErr.message);
    else console.log('Leads count:', leadsCount);
}

run().catch(console.error);
