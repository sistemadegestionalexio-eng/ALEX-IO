require('dotenv').config();
const { supabase } = require('../services/supabaseClient');

async function run() {
    try {
        const { data, error } = await supabase.from('leads').select('*').limit(1);
        if (error) {
            console.error('Error selecting leads:', error.message);
        } else {
            console.log('Leads columns keys:', Object.keys(data[0] || {}));
            console.log('Sample lead:', data[0]);
        }
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

run();
