const { createClient } = require('@supabase/supabase-js');
const { createFailoverClient } = require('./dbFailoverClient');

const isProduction = process.env.NODE_ENV === 'production';
const logMissingConfig = (message) => {
    const prefix = isProduction ? '⛔ FATAL' : '⚠️ Supabase disabled';
    console.error(`${prefix}: ${message}`);
};

// ── URL ───────────────────────────────────────────────────────────────────────
const supabaseUrl = process.env.SUPABASE_URL;

if (!supabaseUrl) {
    logMissingConfig('SUPABASE_URL is not set. Configure it in your environment variables.');
    if (isProduction) process.exit(1);
}

// ── Key validation ────────────────────────────────────────────────────────────
const isKeyValid = (key) => {
    if (!key) return false;
    const normalized = String(key).trim();
    const placeholders = ['your_', 'placeholder', 'changeme', 'dummy', 'example', 'xxxx'];
    if (placeholders.some(p => normalized.toLowerCase().includes(p))) return false;
    return normalized.startsWith('eyJ') || normalized.startsWith('sb_');
};

// ── Select the best available key (NO hardcoded fallbacks) ───────────────────
const supabaseKey =
    (isKeyValid(process.env.SUPABASE_SERVICE_ROLE_KEY) ? process.env.SUPABASE_SERVICE_ROLE_KEY : null) ||
    (isKeyValid(process.env.SUPABASE_SERVICE_KEY)      ? process.env.SUPABASE_SERVICE_KEY      : null) ||
    (isKeyValid(process.env.SUPABASE_ANON_KEY)         ? process.env.SUPABASE_ANON_KEY         : null) ||
    null;

if (!supabaseKey) {
    logMissingConfig('No valid Supabase key found. Set SUPABASE_SERVICE_ROLE_KEY (preferred) or SUPABASE_ANON_KEY.');
    if (isProduction) process.exit(1);
}

// ── Service role key (for admin operations that bypass RLS) ───────────────────
const serviceRoleKey =
    (isKeyValid(process.env.SUPABASE_SERVICE_ROLE_KEY) ? process.env.SUPABASE_SERVICE_ROLE_KEY : null) ||
    (isKeyValid(process.env.SUPABASE_SERVICE_KEY)      ? process.env.SUPABASE_SERVICE_KEY      : null) ||
    null;

if (!serviceRoleKey) {
    console.warn('⚠️  SUPABASE_SERVICE_ROLE_KEY not set. Admin operations will use anon key (limited permissions).');
}

// ── Clients ───────────────────────────────────────────────────────────────────
let supabase = null;
let supabaseAdmin = null;

if (supabaseUrl && supabaseKey) {
    try {
        supabase = createClient(supabaseUrl, supabaseKey, {
            auth: { autoRefreshToken: false, persistSession: false }
        });

        if (serviceRoleKey) {
            supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
                auth: { autoRefreshToken: false, persistSession: false }
            });
            console.log('✅ supabaseAdmin initialized with SERVICE_ROLE_KEY');
        } else {
            supabaseAdmin = null;
            console.warn('⚠️ supabaseAdmin is NULL — SUPABASE_SERVICE_ROLE_KEY not configured. Admin operations will fail.');
        }
    } catch (e) {
        console.error('❌ CRITICAL: Failed to initialize Supabase client:', e.message);
    }
}

if (!supabase) {
    console.error('⛔ FATAL: Supabase client could not be initialized. Missing URL or Key.');
}

const keySource = isKeyValid(process.env.SUPABASE_SERVICE_ROLE_KEY) ? 'SERVICE_ROLE_KEY'
    : isKeyValid(process.env.SUPABASE_SERVICE_KEY)  ? 'SERVICE_KEY'
    : isKeyValid(process.env.SUPABASE_ANON_KEY)     ? 'ANON_KEY'
    : 'MISSING';

console.log(`🔗 Supabase Status: ${supabase ? '✅ Connected' : '❌ Disabled'} (source: ${keySource})`);

// supabaseRaw/supabaseAdminRaw: los clientes REALES, sin envolver -- solo
// para que dbWatchdogService.js reproduzca la cola de escrituras
// pendientes contra Supabase de verdad al recuperarse. Si se usara el
// `supabase` envuelto de abajo para esa reproducción mientras el
// failover sigue activo, cada INSERT se volvería a encolar en vez de
// escribirse -- loop infinito. El resto de la app sigue usando
// `supabase`/`supabaseAdmin` (envueltos) sin ningún cambio de API.
const supabaseRaw = supabase;
const supabaseAdminRaw = supabaseAdmin;

module.exports = {
    supabase: supabase ? createFailoverClient(supabase) : supabase,
    supabaseAdmin: supabaseAdmin ? createFailoverClient(supabaseAdmin) : supabaseAdmin,
    supabaseRaw,
    supabaseAdminRaw,
    isSupabaseEnabled: Boolean(supabase)
};
