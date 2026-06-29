require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

async function inspect() {
    console.log('--- Inspecting Partners ---');
    const { data: partners, error: partnersErr } = await supabase
        .from('partners')
        .select('*');

    if (partnersErr) {
        console.error('Error fetching partners:', partnersErr);
    } else {
        console.log(`Total partners: ${partners.length}`);
        console.log(JSON.stringify(partners, null, 2));
    }

    console.log('\n--- Inspecting Users ---');
    const { data: users, error: usersErr } = await supabase
        .from('users')
        .select('id, email, managed_by_partner_id');

    if (usersErr) {
        console.error('Error fetching users:', usersErr);
    } else {
        console.log(`Total users in public.users: ${users.length}`);
        console.log(JSON.stringify(users, null, 2));
    }
}

inspect();
