const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://euknjjnjcgdlksrcbkde.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV1a25qam5qY2dkbGtzcmNia2RlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NDM3NTEzNSwiZXhwIjoyMDg5OTUxMTM1fQ.2ywPFvZnP7v0CZqy-LPL5yEMvJxvoSRU9wpzmV8VR2E';

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
});

async function getMagicLink() {
    const { data, error } = await adminClient.auth.admin.generateLink({
        type: 'magiclink',
        email: 'visasytrabajos@gmail.com',
    });

    if (error) {
        console.error('Error generating link:', error);
    } else {
        console.log('\n✅ MAGIC LINK GENERATED:');
        console.log(data.properties.action_link);
    }
}

getMagicLink();
