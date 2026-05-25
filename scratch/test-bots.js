const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        console.log('Querying bots from Supabase for tenant eaa787b2-21fe-4655-acec-3cd1b090c363...');
        const { data, error } = await supabase
            .from('bots')
            .select('id, name, tenant_id, created_at, status')
            .eq('tenant_id', 'eaa787b2-21fe-4655-acec-3cd1b090c363')
            .order('created_at', { ascending: false });

        if (error) {
            console.error('Error querying bots:', error);
            return;
        }

        console.log('--- BOTS IN DATABASE ---');
        console.log(JSON.stringify(data, null, 2));
        console.log(`Total bots found: ${data.length}`);
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
