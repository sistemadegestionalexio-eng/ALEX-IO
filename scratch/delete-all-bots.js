const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        const tenantId = 'eaa787b2-21fe-4655-acec-3cd1b090c363';
        console.log(`Hard-deleting all bots for tenant ${tenantId}...`);

        const { data, error } = await supabase
            .from('bots')
            .delete()
            .eq('tenant_id', tenantId);

        if (error) {
            console.error('Error deleting bots:', error);
            return;
        }

        console.log('Successfully deleted all bots. Remaining list:');
        const { data: remaining, error: err2 } = await supabase
            .from('bots')
            .select('*')
            .eq('tenant_id', tenantId);

        console.log(remaining);
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
