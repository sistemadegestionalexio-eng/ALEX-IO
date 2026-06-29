// Diagnostic script for White Label and Partners database check
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing env variables!');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function run() {
    console.log('Testing Supabase Connection...');
    console.log('URL:', supabaseUrl);

    // 1. Check partners table query
    console.log('\n--- 1. Querying partners table ---');
    const { data: partners, error: partnersError } = await supabase
        .from('partners')
        .select('*')
        .limit(1);

    if (partnersError) {
        console.error('Error fetching partners:', partnersError.message);
        console.error(partnersError);
    } else {
        console.log(`Successfully fetched ${partners.length} partners.`);
        if (partners.length > 0) {
            console.log('Sample partner keys:', Object.keys(partners[0]));
            console.log('Sample partner details:', partners[0]);
        } else {
            console.log('No partners exist yet.');
        }
    }

    // 2. Check users table columns
    console.log('\n--- 2. Querying users table for WL column ---');
    const { data: users, error: usersError } = await supabase
        .from('users')
        .select('id, email, managed_by_partner_id')
        .limit(1);

    if (usersError) {
        console.error('Error fetching users:', usersError.message);
    } else {
        console.log(`Successfully fetched ${users.length} users.`);
        if (users.length > 0) {
            console.log('Sample user keys:', Object.keys(users[0]));
        }
    }
}

run();
