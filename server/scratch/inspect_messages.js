require('dotenv').config();
const { supabase } = require('../services/supabaseClient');

async function run() {
    try {
        const { data, error } = await supabase.from('messages').select('*').limit(1);
        if (error) {
            console.error('Error selecting messages:', error.message);
        } else {
            console.log('Messages columns keys:', Object.keys(data[0] || {}));
            console.log('Sample message:', data[0]);
        }
        
        const { data: convs, error: convsErr } = await supabase.from('conversations').select('*').limit(1);
        if (convsErr) {
            console.error('Error selecting conversations:', convsErr.message);
        } else {
            console.log('Conversations columns keys:', Object.keys(convs[0] || {}));
            console.log('Sample conversation:', convs[0]);
        }
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

run();
