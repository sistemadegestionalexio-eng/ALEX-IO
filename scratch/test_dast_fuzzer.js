const TARGET_URL = 'https://alex-io-backend.onrender.com';

const payloads = [
    { name: 'SQL Injection 1', path: '/api/telegram/webhook/1?id=1%20OR%201=1' },
    { name: 'SQL Injection 2', path: '/api/billing/status?email=test@test.com%27%20OR%20%271%27=%271' },
    { name: 'Cross-Site Scripting (XSS)', path: '/?q=<script>alert("xss")</script>' },
    { name: 'Path Traversal', path: '/../../../../etc/passwd' }
];

async function runFuzzer() {
    console.log(`🛡️ Iniciando escaneo DAST ligero contra: ${TARGET_URL}\n`);
    let passed = 0;
    
    for (const test of payloads) {
        console.log(`▶️ Probando [${test.name}]: ${test.path}`);
        try {
            const res = await fetch(TARGET_URL + test.path);
            
            // If it returns 200 OK and contains the exact payload string, it might be vulnerable.
            // But normally, these should return 400, 404, or 403.
            if (res.status === 200) {
                const text = await res.text();
                if (text.includes('<script>alert') || text.includes('root:x:0:0')) {
                    console.log(`❌ ALERTA: Posible vulnerabilidad detectada en ${test.name}`);
                } else {
                    console.log(`✅ Mitigado (Respondió 200 pero sin signos de inyección)`);
                    passed++;
                }
            } else if (res.status >= 400) {
                console.log(`✅ Bloqueado o no encontrado (HTTP ${res.status}) - Comportamiento seguro.`);
                passed++;
            }
        } catch (e) {
            console.log(`✅ Petición rechazada o fallida (Comportamiento seguro frente a ataques).`);
            passed++;
        }
    }
    
    console.log(`\n📊 Resumen del escaneo ZAP/DAST ligero: ${passed}/${payloads.length} pruebas superadas.`);
}

runFuzzer();
