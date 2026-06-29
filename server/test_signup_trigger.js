require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false }
});

function generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

async function runTest() {
    console.log('--- Trigger Test Started ---');
    const testSlug = 'testslug_' + Date.now();
    const testUserId = generateUUID();
    const testUserEmail = `testuser_${Date.now()}@example.com`;
    const testPartnerUserId = generateUUID();
    const testPartnerUserEmail = `testpartner_${Date.now()}@example.com`;
    let partnerId = null;

    try {
        // 1. Create Partner Auth User
        console.log('1. Creating partner auth user...');
        const { data: partnerAuth, error: partnerAuthErr } = await supabaseAdmin.auth.admin.createUser({
            email: testPartnerUserEmail,
            password: 'TestPassword12345!',
            email_confirm: true
        });
        if (partnerAuthErr) throw partnerAuthErr;

        // 2. Create Partner
        console.log('2. Inserting test partner with slug:', testSlug);
        const { data: partner, error: partnerErr } = await supabaseAdmin
            .from('partners')
            .insert({
                user_id: partnerAuth.user.id,
                type: 'reseller',
                referral_code: 'TESTCODE_' + Date.now(),
                referral_slug: testSlug,
                company_name: 'Test Partner Trigger Corp',
                status: 'active',
                is_white_label: true,
                payout_email: testPartnerUserEmail
            })
            .select()
            .single();
        if (partnerErr) throw partnerErr;
        partnerId = partner.id;
        console.log('Partner inserted successfully. ID:', partnerId);

        // 3. Create User with referral_slug in metadata (Simulating client signup)
        console.log('3. Creating client user with referral_slug in metadata...');
        const { data: clientAuth, error: clientAuthErr } = await supabaseAdmin.auth.admin.createUser({
            email: testUserEmail,
            password: 'TestPassword12345!',
            email_confirm: true,
            user_metadata: {
                referral_slug: testSlug
            }
        });
        if (clientAuthErr) throw clientAuthErr;
        const clientUserId = clientAuth.user.id;
        console.log('Client user created in auth. ID:', clientUserId);

        // Wait a brief moment for trigger to run
        await new Promise(resolve => setTimeout(resolve, 1500));

        // 4. Query public.users to see if managed_by_partner_id is set
        console.log('4. Querying public.users for the client...');
        const { data: dbUser, error: dbUserErr } = await supabaseAdmin
            .from('users')
            .select('*')
            .eq('id', clientUserId)
            .single();

        if (dbUserErr) throw dbUserErr;

        console.log('Fetched public.users record:', {
            id: dbUser.id,
            email: dbUser.email,
            managed_by_partner_id: dbUser.managed_by_partner_id
        });

        if (dbUser.managed_by_partner_id === partnerId) {
            console.log('✅ SUCCESS: The trigger correctly linked the user to the partner!');
        } else {
            console.error('❌ FAILURE: managed_by_partner_id is not set to partnerId. Value is:', dbUser.managed_by_partner_id);
        }

    } catch (e) {
        console.error('Test error:', e.message);
    } finally {
        // Cleanup
        console.log('--- Cleaning up ---');
        if (partnerId) {
            await supabaseAdmin.from('partners').delete().eq('id', partnerId);
        }
        await supabaseAdmin.from('users').delete().like('email', 'testpartner_%');
        await supabaseAdmin.from('users').delete().like('email', 'testuser_%');
        
        // delete auth users
        const { data: authUsers } = await supabaseAdmin.auth.admin.listUsers();
        if (authUsers && authUsers.users) {
            for (const u of authUsers.users) {
                if (u.email.startsWith('testpartner_') || u.email.startsWith('testuser_')) {
                    await supabaseAdmin.auth.admin.deleteUser(u.id);
                }
            }
        }
        console.log('Cleanup finished.');
        process.exit(0);
    }
}

runTest();
