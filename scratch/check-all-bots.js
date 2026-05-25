const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        console.log('Querying all bots from Supabase...');
        const { data, error } = await supabase
            .from('bots')
            .select('*');

        if (error) {
            console.error('Error:', error);
            return;
        }

        console.log('--- ALL BOTS ---');
        console.log(data);
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
