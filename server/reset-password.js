// Debug Login - Test authentication directly
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://euknjjnjcgdlksrcbkde.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV1a25qam5qY2dkbGtzcmNia2RlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NDM3NTEzNSwiZXhwIjoyMDg5OTUxMTM1fQ.2ywPFvZnP7v0CZqy-LPL5yEMvJxvoSRU9wpzmV8VR2E';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV1a25qam5qY2dkbGtzcmNia2RlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQzNzUxMzUsImV4cCI6MjA4OTk1MTEzNX0.a9xC0xO-01D8resooEmOOpe8ancv_hQaJN39WFHUqFE';

const EMAIL = 'visasytrabajos@gmail.com';
const PASSWORD = 'Sofi2030$';

async function debugLogin() {
    // 1. Admin client - get user details
    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false }
    });

    console.log('=== 1. CHECKING USER DETAILS (Admin) ===');
    const { data: { users }, error: listErr } = await adminClient.auth.admin.listUsers();
    if (listErr) {
        console.error('Error listing users:', listErr);
        return;
    }
    
    const user = users.find(u => u.email === EMAIL);
    if (!user) {
        console.error(`❌ User ${EMAIL} NOT FOUND`);
        console.log('All users:', users.map(u => ({ email: u.email, id: u.id })));
        return;
    }

    console.log('User found:');
    console.log('  ID:', user.id);
    console.log('  Email:', user.email);
    console.log('  Email confirmed:', user.email_confirmed_at);
    console.log('  Phone confirmed:', user.phone_confirmed_at);
    console.log('  Created:', user.created_at);
    console.log('  Updated:', user.updated_at);
    console.log('  Last sign in:', user.last_sign_in_at);
    console.log('  Banned:', user.banned_until);
    console.log('  Role:', user.role);
    console.log('  User metadata:', JSON.stringify(user.user_metadata));
    console.log('  App metadata:', JSON.stringify(user.app_metadata));
    console.log('  Identities:', user.identities?.length, user.identities?.map(i => i.provider));

    // 2. Try sign in with anon key (like the frontend does)
    console.log('\n=== 2. ATTEMPTING LOGIN (Anon Client) ===');
    const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false }
    });

    const { data: signInData, error: signInErr } = await anonClient.auth.signInWithPassword({
        email: EMAIL,
        password: PASSWORD
    });

    if (signInErr) {
        console.error('❌ LOGIN FAILED:', signInErr.message);
        console.error('   Status:', signInErr.status);
        console.error('   Full error:', JSON.stringify(signInErr));
        
        // 3. Try to force-reset password again and retry
        console.log('\n=== 3. FORCE RESETTING PASSWORD ===');
        const { error: resetErr } = await adminClient.auth.admin.updateUserById(user.id, {
            password: PASSWORD,
            email_confirm: true,
            ban_duration: '0'  // Unban if banned
        });
        
        if (resetErr) {
            console.error('Reset failed:', resetErr.message);
            return;
        }
        console.log('✅ Password reset done. Retrying login...');

        // Wait a moment
        await new Promise(r => setTimeout(r, 2000));

        // Retry
        const { data: retryData, error: retryErr } = await anonClient.auth.signInWithPassword({
            email: EMAIL,
            password: PASSWORD
        });

        if (retryErr) {
            console.error('❌ RETRY FAILED:', retryErr.message);
            console.error('   Full:', JSON.stringify(retryErr));
        } else {
            console.log('✅ RETRY LOGIN SUCCESS!');
            console.log('   Access token:', retryData.session?.access_token?.substring(0, 30) + '...');
            console.log('   User ID:', retryData.user?.id);
        }
    } else {
        console.log('✅ LOGIN SUCCESS!');
        console.log('   Access token:', signInData.session?.access_token?.substring(0, 30) + '...');
        console.log('   User ID:', signInData.user?.id);
        console.log('   Email:', signInData.user?.email);
    }
}

debugLogin().catch(console.error);
