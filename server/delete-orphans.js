require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function run() {
    if (!supabaseAdmin) {
        console.error('Supabase admin client not initialized.');
        process.exit(1);
    }

    console.log('=== SANITY CHECK & DELETE ORPHAN BOTS ===\n');

    // 1. SELECT COUNT(*) FROM bots WHERE tenant_id IS NULL;
    console.log('1. Checking count of orphan bots (tenant_id IS NULL)...');
    const { count: beforeCount, error: countErr1 } = await supabaseAdmin
        .from('bots')
        .select('*', { count: 'exact', head: true })
        .is('tenant_id', null);

    if (countErr1) {
        console.error('Error fetching count before delete:', countErr1.message);
        process.exit(1);
    }
    console.log(`Orphan bots count before deletion: ${beforeCount}`);

    if (beforeCount === 0) {
        console.log('No orphan bots found. Nothing to delete.');
        process.exit(0);
    }

    // 2. DELETE FROM bots WHERE tenant_id IS NULL;
    console.log('\n2. Deleting orphan bots...');
    const { data: deletedRows, error: deleteErr } = await supabaseAdmin
        .from('bots')
        .delete()
        .is('tenant_id', null)
        .select();

    if (deleteErr) {
        console.error('Error deleting orphan bots:', deleteErr.message);
        process.exit(1);
    }
    console.log(`Deleted rows count: ${deletedRows ? deletedRows.length : 'unknown'}`);

    // 3. SELECT COUNT(*) FROM bots WHERE tenant_id IS NULL;
    console.log('\n3. Checking count of orphan bots after deletion...');
    const { count: afterCount, error: countErr2 } = await supabaseAdmin
        .from('bots')
        .select('*', { count: 'exact', head: true })
        .is('tenant_id', null);

    if (countErr2) {
        console.error('Error fetching count after delete:', countErr2.message);
        process.exit(1);
    }
    console.log(`Orphan bots count after deletion: ${afterCount}`);
}

run().catch(console.error);
