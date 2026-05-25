const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        console.log('Querying users from Supabase...');
        const { data, error } = await supabase
            .from('profiles')
            .select('*');

        if (error) {
            console.error('Error querying users:', error);
            return;
        }

        console.log('--- USERS IN DATABASE ---');
        console.log(JSON.stringify(data, null, 2));
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
