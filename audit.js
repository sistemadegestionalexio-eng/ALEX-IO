const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

console.log("--- 1. Archivos en server/routes ---");
const routes = fs.readdirSync(path.join(__dirname, 'server', 'routes')).sort();
console.log(routes.join('\n'));

console.log("\n--- 2. Conteo de líneas de conectores ---");
const filesToCount = routes.filter(f => /webhook|meta|telegram|line|kakao|qq|discord|tiktok/i.test(f));
filesToCount.forEach(f => {
    const content = fs.readFileSync(path.join(__dirname, 'server', 'routes', f), 'utf-8');
    console.log(`${content.split('\n').length} server/routes/${f}`);
});

console.log("\n--- 3. index.js registro ---");
const indexContent = fs.readFileSync(path.join(__dirname, 'server', 'index.js'), 'utf-8');
const indexLines = indexContent.split('\n');
indexLines.forEach((line, i) => {
    if (/(telegram|line|kakao|qq|discord|tiktok|meta)/i.test(line) && /(require|app\.use|router)/i.test(line)) {
        console.log(`${i+1}: ${line.trim()}`);
    }
});

console.log("\n--- 4. ChannelHub.jsx ---");
try {
    const channelHubContent = fs.readFileSync(path.join(__dirname, 'client', 'src', 'components', 'ChannelHub.jsx'), 'utf-8');
    const chLines = channelHubContent.split('\n');
    chLines.forEach((line, i) => {
        if (/id:/i.test(line)) {
            console.log(`${i+1}: ${line.trim()}`);
        }
    });
} catch(e) {
    console.log("ChannelHub.jsx no encontrado o error: " + e.message);
}

console.log("\n--- 5. Query BD (Simulada/Llamada si hay env) ---");
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { createClient } = require('@supabase/supabase-js');
if (process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY);
    supabase.rpc('run_sql_query', { query: "SELECT provider, COUNT(*) as cantidad FROM bots GROUP BY provider ORDER BY cantidad DESC;" })
    .then(res => console.log(res))
    .catch(e => {
        // Fallback to select
        supabase.from('bots').select('provider').then(({data}) => {
            if(!data) return console.log("No data");
            const counts = {};
            data.forEach(r => counts[r.provider] = (counts[r.provider] || 0) + 1);
            console.log(counts);
        });
    });
} else {
    console.log("No se puede conectar a Supabase sin variables .env locales");
}
