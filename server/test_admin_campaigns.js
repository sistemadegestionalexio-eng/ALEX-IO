const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabaseAdmin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function run() {
    console.log('Simulating admin campaigns endpoint...');
    try {
        const { data: campaigns, error: campaignsError } = await supabaseAdmin
            .from('campaigns')
            .select('*')
            .order('created_at', { ascending: false });
        
        if (campaignsError) {
            console.error('Campaigns query failed:', campaignsError.message, campaignsError);
            return;
        }

        console.log(`Success querying campaigns. Found: ${campaigns.length} campaigns.`);

        // Fetch users to map names in memory
        const { data: users, error: usersError } = await supabaseAdmin
            .from('users')
            .select('id, full_name, company_name');

        if (usersError) {
            console.error('Users query failed:', usersError.message, usersError);
            return;
        }

        console.log(`Success querying users. Found: ${users.length} users.`);

        const tenantMap = {};
        if (users) {
            users.forEach(u => {
                tenantMap[u.id] = u.full_name || u.company_name || 'Sin nombre';
            });
        }

        const data = (campaigns || []).map(c => ({
            ...c,
            tenants: c.tenant_id ? { nombre: tenantMap[c.tenant_id] || 'Sin nombre' } : null
        }));

        console.log('Mapping completed. Sample data:', data.slice(0, 2));
    } catch (err) {
        console.error('Unexpected exception:', err.message, err);
    }
}

run();
