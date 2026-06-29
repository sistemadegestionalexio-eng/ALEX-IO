require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing env vars');
    process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, supabaseKey);

async function checkUser() {
    console.log('Listing users from Supabase Auth...');
    const { data: { users }, error } = await supabaseAdmin.auth.admin.listUsers();
    
    if (error) {
        console.error('Error listing users:', error.message);
        process.exit(1);
    }
    
    console.log(`Total auth users: ${users.length}`);
    const adminUser = users.find(u => u.email.toLowerCase().trim() === 'visasytrabajos@gmail.com');
    
    if (adminUser) {
        console.log('✅ Found admin user in Supabase Auth:');
        console.log('ID:', adminUser.id);
        console.log('Email:', adminUser.email);
        console.log('Metadata:', adminUser.user_metadata);
        console.log('Email Confirmed:', !!adminUser.email_confirmed_at);
    } else {
        console.error('❌ User visasytrabajos@gmail.com NOT found in Supabase Auth!');
    }
    process.exit(0);
}

checkUser();
