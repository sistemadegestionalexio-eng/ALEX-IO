const { supabase } = require('../server/services/supabaseClient');

async function test() {
    try {
        const botId = 'd6038d84-6879-49f8-b260-6ef1041d327d';
        console.log(`Checking configs & sessions for bot ${botId}...`);

        const { data: configs, error: err1 } = await supabase
            .from('bot_configs')
            .select('*')
            .eq('instance_id', botId);

        const { data: sessions, error: err2 } = await supabase
            .from('whatsapp_sessions')
            .select('*')
            .eq('instance_id', botId);

        console.log('--- CONFIGS ---', configs);
        console.log('--- SESSIONS ---', sessions);
    } catch (e) {
        console.error('Exception:', e.message);
    }
}

test();
