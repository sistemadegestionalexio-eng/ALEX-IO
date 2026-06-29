const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabaseAdmin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function clean() {
    console.log('--- Cleaning Up Test Partners & Users ---');

    try {
        // 1. Fetch test partners
        const { data: partners, error: pErr } = await supabaseAdmin
            .from('partners')
            .select('id, user_id, company_name, payout_email');

        if (pErr) throw pErr;

        const testPartners = partners.filter(p => 
            p.company_name?.toLowerCase().includes('test') || 
            p.company_name?.toLowerCase().includes('prueba') ||
            p.payout_email?.toLowerCase().includes('test') || 
            p.payout_email?.toLowerCase().includes('prueba')
        );

        console.log(`Found ${testPartners.length} test partners to delete.`);

        for (const partner of testPartners) {
            console.log(`Deleting partner: ${partner.company_name} (ID: ${partner.id})`);
            
            // Delete from partners table (cascades or drops reference)
            await supabaseAdmin.from('partners').delete().eq('id', partner.id);
            
            if (partner.user_id) {
                // Delete public.users row
                await supabaseAdmin.from('users').delete().eq('id', partner.user_id);
                // Delete auth.users row
                await supabaseAdmin.auth.admin.deleteUser(partner.user_id);
                console.log(`Deleted associated auth user: ${partner.user_id}`);
            }
        }

        // 2. Fetch other test users not linked to partners
        const { data: users, error: uErr } = await supabaseAdmin
            .from('users')
            .select('id, email, company_name');

        if (uErr) throw uErr;

        const testUsers = users.filter(u => 
            u.email?.toLowerCase().includes('test') || 
            u.email?.toLowerCase().includes('prueba') ||
            u.company_name?.toLowerCase().includes('test') ||
            u.company_name?.toLowerCase().includes('prueba')
        );

        console.log(`Found ${testUsers.length} other test users to delete.`);

        for (const user of testUsers) {
            console.log(`Deleting user: ${user.email} (ID: ${user.id})`);
            await supabaseAdmin.from('users').delete().eq('id', user.id);
            await supabaseAdmin.auth.admin.deleteUser(user.id);
        }

        console.log('\n✅ Cleanup completed successfully.');

    } catch (e) {
        console.error('Cleanup failed:', e.message, e);
    }
}

clean();
