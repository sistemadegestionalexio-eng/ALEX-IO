#!/usr/bin/env node
/**
 * server/scripts/simulate-voice-call.js
 *
 * Simulador de llamada de voz -- CLI manual, no parte de npm test.
 *
 * El dueño todavía no tiene una línea de Telnyx real para probar la Fase 1
 * (CLAUDE.md sección 110). Esto conecta DIRECTO al mismo WebSocket real de
 * Conversation Relay (server/services/telnyxConversationRelayService.js)
 * que Telnyx usaría en una llamada real -- mismo código, mismo cerebro
 * (generateResponse()), mismo bot real -- pero sin pasar por Telnyx: en vez
 * de hablarle por teléfono, escribís en la terminal y el bot te contesta
 * como si lo hubiera dicho por voz. No hace falta ningún número de teléfono
 * ni cuenta de Telnyx para esto -- es una prueba directa del cerebro
 * conectado en la Fase 1, no de Telnyx en sí (esa parte -- STT/TTS/latencia
 * real del teléfono -- solo se puede confirmar con una llamada real).
 *
 * Uso interactivo (recomendado, conversación real por turnos):
 *   node server/scripts/simulate-voice-call.js
 *   node server/scripts/simulate-voice-call.js --tenant <uuid> --instance <id>
 *
 * Uso de una sola pasada (para probar rápido sin quedarte escribiendo):
 *   node server/scripts/simulate-voice-call.js --demo
 *
 * Por default usa el bot real "Dueño WhatsApp" (mismo prompt que ya
 * responde por WhatsApp, CLAUDE.md sección 93) contra producción -- se
 * puede apuntar a cualquier otro bot real con --tenant/--instance, o a un
 * servidor local con --url ws://localhost:3000.
 */
const WebSocket = require('ws');
const readline = require('readline');

const DEFAULT_WS_URL = 'wss://whatsapp-fullstack-ylsx.onrender.com/api/telnyx/voice-relay/stream';
const DEFAULT_TENANT_ID = '3c7c45b2-337c-4bb9-9048-6ded5d969238'; // "Dueño WhatsApp"
const DEFAULT_INSTANCE_ID = 'v5_4649901f-e0e8-4bf4-9598-9ecd087b1b2b';

function parseArgs(argv) {
    const args = { demo: false };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--tenant') args.tenant = argv[++i];
        else if (argv[i] === '--instance') args.instance = argv[++i];
        else if (argv[i] === '--url') args.url = argv[++i];
        else if (argv[i] === '--demo') args.demo = true;
    }
    return args;
}

const args = parseArgs(process.argv.slice(2));
const tenantId = args.tenant || DEFAULT_TENANT_ID;
const instanceId = args.instance || DEFAULT_INSTANCE_ID;
const baseUrl = args.url || DEFAULT_WS_URL;
const wsUrl = `${baseUrl}?tenantId=${encodeURIComponent(tenantId)}&instanceId=${encodeURIComponent(instanceId)}`;

const DEMO_TURNS = [
    'Hola, buenas',
    '¿En qué me podés ayudar?',
    'Gracias, eso es todo por ahora'
];

console.log('📞 Simulador de llamada de voz -- ALEX IO (sin Telnyx, sin teléfono real)');
console.log(`   Tenant:   ${tenantId}`);
console.log(`   Bot:      ${instanceId}`);
console.log(`   WS real:  ${wsUrl}`);
console.log('   (esta es la misma conexión que usaría una llamada real -- el bot no sabe que no estás llamando de verdad)\n');

const ws = new WebSocket(wsUrl);
let waitingReply = null;

ws.on('open', () => {
    ws.send(JSON.stringify({
        type: 'setup',
        callSid: `sim_${Date.now()}`,
        callControlId: 'simulated',
        from: '+10000000000',
        to: '+19999999999'
    }));

    if (args.demo) {
        runDemo();
    } else {
        startInteractive();
    }
});

ws.on('message', (raw) => {
    let frame;
    try { frame = JSON.parse(raw.toString()); } catch { return; }
    if (frame.type === 'text' && waitingReply) {
        console.log(`🤖 Bot: ${frame.token}\n`);
        const resolve = waitingReply;
        waitingReply = null;
        resolve();
    }
});

ws.on('error', (err) => {
    console.error('❌ No se pudo conectar al WebSocket real:', err.message);
    process.exit(1);
});

ws.on('close', () => {
    console.log('📴 Llamada simulada terminada.');
    process.exit(0);
});

function sayToBot(text) {
    return new Promise((resolve) => {
        console.log(`🗣️  Vos:  ${text}`);
        waitingReply = resolve;
        ws.send(JSON.stringify({ type: 'prompt', last: true, voicePrompt: text }));
    });
}

async function runDemo() {
    for (const turn of DEMO_TURNS) {
        await sayToBot(turn);
    }
    ws.close();
    process.exit(0);
}

function startInteractive() {
    console.log('Escribí lo que "dirías" por teléfono y Enter. Escribí "salir" para colgar.\n');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '🗣️  Vos:  ' });
    rl.prompt();

    // Cola explícita + flag `busy`, en vez de rl.pause()/resume() -- con
    // stdin no interactivo (pegar varias líneas de una, o pipear input,
    // como en la propia verificación de este script) readline puede tener
    // ya parseadas todas las líneas del chunk ANTES de que el handler
    // async llegue a pausar el stream, así que pause() no alcanza a
    // frenar el próximo 'line'. Bug real encontrado verificando el propio
    // script -- "salir" podía colgar la llamada a mitad de un turno en
    // curso. Con la cola, cada línea se procesa recién cuando la anterior
    // terminó, sin importar cuántas hayan llegado juntas.
    let busy = false;
    let stdinEnded = false;
    const queue = [];

    async function processLine(text) {
        busy = true;
        if (['salir', 'exit', 'colgar'].includes(text.toLowerCase())) {
            rl.close();
            ws.close();
            return;
        }
        await new Promise((resolve) => {
            waitingReply = resolve;
            ws.send(JSON.stringify({ type: 'prompt', last: true, voicePrompt: text }));
        });
        busy = false;
        if (queue.length > 0) {
            await processLine(queue.shift());
        } else if (stdinEnded) {
            // Llegó EOF (pipe cerrado, Ctrl+D) mientras este turno estaba en
            // vuelo y no quedó nada en cola -- no hay más input posible,
            // cerrar directo en vez de llamar rl.prompt() sobre una
            // interfaz ya cerrada (tira excepción).
            if (ws.readyState === WebSocket.OPEN) ws.close();
        } else {
            rl.prompt();
        }
    }

    rl.on('line', (line) => {
        const text = line.trim();
        if (!text) { if (!busy) rl.prompt(); return; }
        if (busy) { queue.push(text); return; }
        processLine(text);
    });

    rl.on('close', () => {
        // readline dispara 'close' tanto por rl.close() explícito ("salir")
        // como por EOF real de stdin (pipe cerrado, Ctrl+D) -- este segundo
        // caso puede llegar MIENTRAS un turno sigue en vuelo (`busy`), y
        // matar el proceso ahí mismo cortaba la llamada a mitad de la
        // respuesta del bot (bug real encontrado verificando este mismo
        // script con stdin no interactivo). Si hay un turno en curso, se
        // deja terminar -- `processLine()` revisa `stdinEnded` para decidir
        // si cierra directo en vez de reintentar `rl.prompt()`.
        stdinEnded = true;
        if (busy) return;
        if (ws.readyState === WebSocket.OPEN) ws.close();
    });
}
