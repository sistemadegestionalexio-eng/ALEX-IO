const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        console.log('Checking whatsapp_auth_state table...');
        const { data, error } = await supabase
            .from('whatsapp_auth_state')
            .select('*')
            .limit(1);

        if (error) {
            console.error('Error querying whatsapp_auth_state:', error);
            return;
        }

        console.log('whatsapp_auth_state table exists! First row preview:', data);
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
