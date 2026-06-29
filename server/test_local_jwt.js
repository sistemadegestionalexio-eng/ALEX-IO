require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;
const BACKEND_URL = 'https://whatsapp-fullstack-ylsx.onrender.com';

const email = 'visasytrabajos@gmail.com';
const password = 'AlexioAdmin2026';

const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false }
});

async function testLocalJwt() {
    console.log('1. Signing in to Supabase Auth...');
    const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
    if (signInErr) {
        console.error('Supabase Login Failed:', signInErr.message);
        process.exit(1);
    }
    
    const supabaseToken = signInData.session.access_token;
    console.log('✅ Supabase Auth successful.');
    
    console.log('2. Exchanging Supabase token for local backend JWT...');
    const exchangeRes = await fetch(`${BACKEND_URL}/api/auth/session-exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: supabaseToken })
    });
    
    console.log(`Exchange HTTP status: ${exchangeRes.status}`);
    const exchangeJson = await exchangeRes.json();
    
    if (!exchangeRes.ok) {
        console.error('❌ Session Exchange failed:', exchangeJson);
        process.exit(1);
    }
    
    const localJwt = exchangeJson.token;
    console.log('✅ Local JWT obtained successfully. Token preview:', localJwt.substring(0, 30));
    
    console.log('3. Fetching /api/auth/me using the local JWT...');
    const meRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
        method: 'GET',
        headers: {
            'Authorization': `Bearer ${localJwt}`
        }
    });
    
    console.log(`Me HTTP status: ${meRes.status}`);
    const meJson = await meRes.json();
    
    if (meRes.ok) {
        console.log('✅ Success! /api/auth/me validated the token correctly. Response:', meJson);
    } else {
        console.error('❌ Failure: /api/auth/me rejected the local JWT token! Response:', meJson);
    }
    process.exit(0);
}

testLocalJwt();
