const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function run() {
    console.log('Inserting campaign using only id...');
    const campaignId = 'bc_test_diag_' + Date.now();
    const { data, error } = await supabase
        .from('campaigns')
        .insert({
            id: campaignId
        })
        .select();

    if (error) {
        console.error('Insert error:', error.message, error);
    } else {
        console.log('Insert success! Columns returned:', Object.keys(data[0] || {}));
        console.log('Row data:', data[0]);
        // Clean up
        await supabase.from('campaigns').delete().eq('id', campaignId);
        console.log('Clean up finished.');
    }
}

run();
