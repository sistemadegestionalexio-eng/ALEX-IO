#!/usr/bin/env node
// Protocolo Fénix -- Fase 0.3: qué secretos tienen que estar en el vault.
//
// server/.env.example está desactualizado (confirmado: le faltan Stripe,
// PayPal, MercadoPago, Discord, Anthropic, DeepSeek, Cloudflare, wallets
// cripto y más, todos usados de verdad en el código). En vez de mantener
// una lista a mano que se pudre igual, este script escanea
// `process.env.X` en todo server/**/*.js y separa lo que probablemente es
// un secreto real (token/key/password/webhook secret/wallet) de lo que es
// config operativa (puertos, flags, URLs públicas) -- por heurística de
// nombre, documentada abajo, no perfecta pero mucho más honesta que un
// archivo estático desincronizado.
//
// Uso: node scripts/list-required-secrets.js

const fs = require('fs');
const path = require('path');

const SERVER_DIR = path.join(__dirname, '..', 'server');

const NOT_SECRET_EXACT = new Set([
  'PORT', 'NODE_ENV', 'HOST', 'LOG_LEVEL', 'PATH', 'MAX_BOTS',
  'ALLOWED_ORIGINS', 'ALLOW_BULK_RESET', 'IS_CALIBRATING',
  'SESSION_STALE_HOURS', 'WORKER_ID', 'PAGER_PROVIDER',
  'SENTRY_TRACES_RATE', 'PAYPAL_ENV', 'PAYPAL_MODE',
  'WHATSAPP_API_VERSION', 'WHATSAPP_IGNORE_GROUPS',
  'WHATSAPP_MAX_RECONNECT_ATTEMPTS', 'META_API_VERSION',
  'META_SUBSCRIBED_FIELDS', 'PROMPT_VERSIONS_TABLE',
  'WHATSAPP_SESSIONS_TABLE', 'SUPABASE_SESSIONS_TABLE', 'ADMIN_EMAIL',
  'EMAIL_DOMAIN', 'GHL_PIPELINE_ID', 'FFMPEG_PATH', 'HTTPS_PROXY',
  'HTTP_PROXY', 'PROXY_URL',
]);

// Sufijos/patrones que indican "es config, no secreto" salvo que también
// matcheen el patrón de secreto de abajo.
const NOT_SECRET_PATTERN = /^(VITE_|FEATURE_)/;
const NOT_SECRET_SUFFIX = /(_URL|_URI|_ID|_VERSION|_BUDGET_USD)$/;

// Si el nombre matchea esto, se considera secreto real aunque también
// matchee un patrón de "no secreto" de arriba (ej: *_WEBHOOK_SECRET
// termina distinto a _URL/_URI así que no colisiona, pero por las dudas
// esta lista gana siempre).
const SECRET_PATTERN = /(SECRET|TOKEN|KEY|PASSWORD|_PASS$|WALLET|_DSN$|CRON_MASTER|BYPASS)/;

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

function extractEnvVars(files) {
  const found = new Set();
  const re = /process\.env\.([A-Z0-9_]+)/g;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = re.exec(content))) found.add(m[1]);
  }
  return [...found].sort();
}

function classify(name) {
  if (SECRET_PATTERN.test(name)) return 'secret';
  if (NOT_SECRET_EXACT.has(name)) return 'config';
  if (NOT_SECRET_PATTERN.test(name)) return 'config';
  if (NOT_SECRET_SUFFIX.test(name)) return 'config';
  return 'review'; // ni claramente secreto ni claramente config -- revisar a mano
}

const files = walk(SERVER_DIR);
const vars = extractEnvVars(files);

const groups = { secret: [], config: [], review: [] };
for (const v of vars) groups[classify(v)].push(v);

console.log(`# Variables de entorno detectadas en server/**/*.js (${vars.length} total)`);
console.log(`# Generado ${new Date().toISOString().slice(0, 10)} -- correr de nuevo antes de repoblar el vault, no confiar en una copia vieja de esta salida.\n`);

console.log(`## Secretos reales (${groups.secret.length}) -- estos van al vault de la Fase 0.3`);
for (const v of groups.secret) console.log(`- ${v}`);

console.log(`\n## Config operativa, no secreta (${groups.config.length}) -- no necesitan vault, pueden ir en el .env sin cifrar extra`);
for (const v of groups.config) console.log(`- ${v}`);

if (groups.review.length) {
  console.log(`\n## Sin clasificar por heurística (${groups.review.length}) -- revisar a mano, podrían ser secreto o config`);
  for (const v of groups.review) console.log(`- ${v}`);
}
