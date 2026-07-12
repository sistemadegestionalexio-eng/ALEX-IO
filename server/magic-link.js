const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('❌ Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en el entorno. Este script las lee de variables de entorno -- nunca hardcodear la service_role key acá (ver CLAUDE.md sección 22, hallazgo de seguridad 11 julio 2026).');
    process.exit(1);
}

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
});

async function getMagicLink() {
    const targetEmail = process.env.MAGIC_LINK_EMAIL;
    if (!targetEmail) {
        console.error('❌ Falta MAGIC_LINK_EMAIL en el entorno -- el email para el que generar el link ya no está hardcodeado.');
        process.exit(1);
    }
    const { data, error } = await adminClient.auth.admin.generateLink({
        type: 'magiclink',
        email: targetEmail,
    });

    if (error) {
        console.error('Error generating link:', error);
    } else {
        console.log('\n✅ MAGIC LINK GENERATED:');
        console.log(data.properties.action_link);
    }
}

getMagicLink();
