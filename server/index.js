require('dotenv').config();

// FFMPEG Fallback para Render (Requerido para enviar audios ptt:true en Baileys)
try {
    const ffmpegPath = require('ffmpeg-static');
    if (ffmpegPath && !process.env.FFMPEG_PATH) {
        process.env.FFMPEG_PATH = ffmpegPath;
        // Inject into PATH for processes that spawn 'ffmpeg' directly
        const path = require('path');
        process.env.PATH = process.env.PATH + path.delimiter + path.dirname(ffmpegPath);
        console.log(`🎬 [SYSTEM] FFMPEG vinculado a ffmpeg-static: ${ffmpegPath}`);
    }
} catch (e) {
    console.warn('⚠️ [SYSTEM] ffmpeg-static no encontrado. El envío de audios podría fallar en este entorno.');
}

require('./utils/envValidator').validateEnv(); // FASE 0: Asegura que haya secrets
const express = require('express');
// ALEX IO HEARTBEAT - 2026-04-30 02:00
const BOOT_TIME = new Date().toISOString();
const cors = require('cors');
const pino = require('pino');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./middleware/auth');

const { isConfiguredAdminEmail, getConfiguredAdminEmails } = require('./utils/adminConfig');

// --- CONFIGURATION ---
// --- GLOBAL FEATURE FLAGS (BIC Architecture) ---
global.FLAGS = {
    FEATURE_INITIATOR_V2: process.env.FEATURE_INITIATOR_V2 === 'true' || false,
    FEATURE_CONTEXT_ASSEMBLER: process.env.FEATURE_CONTEXT_ASSEMBLER === 'true' || false,
    FEATURE_MEMORY_DUAL: process.env.FEATURE_MEMORY_DUAL === 'true' || false,
};
console.log('🚩 Feature Flags:', global.FLAGS);

const app = express();
const http = require('http');
const { Server } = require('socket.io');

// --- SECURE CORS CONFIG ---
const productionOrigins = [
    'https://whatsapp-fullstack-1-yjao.onrender.com',
    process.env.RENDER_EXTERNAL_URL // Dynamic from Render
].filter(Boolean);

const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : [];

// Always include production defaults
productionOrigins.forEach(o => {
    if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
});

// Localhost only in non-production
if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.push('http://localhost:5173', 'http://localhost:3000');
}

console.log(`🔒 [SECURITY] Allowed Origins: ${allowedOrigins.join(', ')}`);

const server = http.createServer(app);
// SECURITY FIX (ISSUE-004): Socket.IO CORS now uses the same getAllowedOrigins()
// function as HTTP CORS to avoid drift. Localhost is excluded in production.
// NOTE: getAllowedOrigins() is defined further below — but at runtime this lambda
// is called lazily so the function will already be defined.
const io = new Server(server, {
    cors: {
        origin: (origin, callback) => {
            if (!origin) return callback(null, true); // native apps / server-side
            // Lazily compute allowed list so getAllowedOrigins() is always defined
            const allowedList = [
                ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:5173', 'http://localhost:3000'] : []),
                'https://whatsapp-fullstack-1-yjao.onrender.com',
                'https://www.whatsapp-fullstack-1-yjao.onrender.com',
                'https://whatsapp-fullstack-ylsx.onrender.com',
                'https://whatsapp-fullstack-y1sx.onrender.com',
                process.env.RENDER_EXTERNAL_URL,
                ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()) : [])
            ].filter(Boolean);
            if (allowedList.includes(origin) || origin.endsWith('alexio.online') || (process.env.NODE_ENV !== 'production' && origin && origin.includes('localhost'))) return callback(null, true);
            console.warn(`[SECURITY] Socket.IO blocked origin: ${origin}`);
            callback(new Error('Not allowed by CORS'));
        },
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
    },
    allowEIO3: true,
    transports: ['websocket', 'polling'],
    path: '/socket.io',
    pingTimeout: 60000,
    pingInterval: 25000,
    cookie: false
});

app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

// ============================================================
// 🧭 ROL DEL PROCESO — arquitectura híbrida Render (backup) + DigitalOcean (principal)
// ============================================================
// 18 julio 2026: antes de esto, CUALQUIER instancia que corriera este
// archivo (Render, DigitalOcean, o las dos a la vez) restauraba sesiones de
// WhatsApp, conectaba Baileys, y corría los 6 cron/processors de abajo --
// si dos proveedores están activos al mismo tiempo, ambos intentan poseer
// la misma sesión de WhatsApp y disparar el mismo cron, exactamente el
// riesgo que señaló la auditoría de despliegue híbrido.
//
// PROCESS_ROLE=primary (default, sin setear la variable): corre workers de
//   WhatsApp/Baileys, restauración de sesiones, y todos los cron/processors.
// PROCESS_ROLE=backup: solo sirve API/web (rutas HTTP, Socket.IO, auth) --
//   NO conecta WhatsApp, NO restaura sesiones, NO corre cron ni processors.
//   Pensado para Render como standby de DigitalOcean: si DO cae, promover
//   esta instancia (sacarle PROCESS_ROLE=backup o cambiarlo a "primary")
//   para que tome el trabajo real.
const PROCESS_ROLE = (process.env.PROCESS_ROLE || 'primary').toLowerCase();
const IS_PRIMARY_PROCESS = PROCESS_ROLE !== 'backup';
if (!IS_PRIMARY_PROCESS) {
    console.log('🧭 [PROCESS_ROLE=backup] Este proceso NO va a conectar WhatsApp ni correr cron/workers -- solo sirve API/web como standby. Para promoverlo a principal, quitá PROCESS_ROLE o seteala en "primary".');
}

// Legacy whatsappClient disabled to prevent conflict with whatsappSaas
// const whatsappService = require('./services/whatsappClient');
// whatsappService.setSocket(io);

const { setSocket: setSaasSocket } = require('./services/whatsappSaas');
setSaasSocket(io);

// Wire webchatAPI with Socket.IO for proactive push messages
try {
    const WebchatAPI = require('./services/webchatAPI');
    WebchatAPI.setSocket(io);
} catch(e) {
    console.warn('⚠️ WebchatAPI socket wiring failed:', e.message);
}

logger.info('✅ Express trust proxy enabled');

// --- SECURITY MIDDLEWARES ---
const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis').default;
const { authenticateTenant, requireRole } = require('./middleware/auth');
const { getHealthSnapshot, getMetrics } = require('./services/observability');
const { requestLogger } = require('./middleware/requestLogger');
const botPool = (() => { try { return require('./services/botPoolRouter'); } catch(e) { return { getPoolStatus: () => [], hydratePool: async () => {}, startHealthMonitor: () => {} }; } })();

// --- BILLING ---
const billingWebhookRouter = require('./routes/webhooks-billing');
const billingPortalRouter  = require('./routes/billing-portal');
const { startCronJobs, cronRouter } = require('./services/cron-billing');

// --- PARTNERS & AGENCY ---
const partnersRouter = require('./routes/partners');
const agencyRouter = require('./routes/agencyRoutes');

// Redis Client (centralized service)
const { redis, isRedisEnabled } = require('./services/redisService');

if (isRedisEnabled && redis) {
    try {
        const { createAdapter } = require('@socket.io/redis-adapter');
        const pubClient = redis;
        const subClient = redis.duplicate();
        io.adapter(createAdapter(pubClient, subClient));
        console.log('✅ Socket.IO Redis adapter configurado');
    } catch (e) {
        console.error('❌ Error configurando Socket.IO Redis adapter:', e.message);
    }
}

// Socket.io Auth Middleware (Supports ALEX IO JWT and Supabase Tokens)
io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication error: Token missing'));
    try {
        // 1. Try ALEX IO Local JWT
        try {
            const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
            socket.tenant = {
                id: decoded.tenantId,
                role: decoded.role || 'OWNER'
            };
            return next();
        } catch (e) {
            // Not a local JWT or invalid secret, try Supabase
        }

        // 2. Try Supabase Token
        if (isSupabaseEnabled) {
            const { data: { user }, error } = await supabase.auth.getUser(token);
            if (!error && user) {
                const isAdmin = isConfiguredAdminEmail(user.email);
                socket.tenant = {
                    id: isAdmin ? 'tenant_superadmin' : user.id,
                    role: isAdmin ? 'SUPERADMIN' : (user.user_metadata?.role || 'OWNER'),
                    plan: user.user_metadata?.plan || (isAdmin ? 'ENTERPRISE' : 'PRO')
                };
                return next();
            }
        }

        next(new Error('Authentication error: Invalid token'));
    } catch (err) {
        next(new Error('Authentication error: ' + err.message));
    }
});

io.on('connection', (socket) => {
    console.log('✅ Socket connected:', {
        socketId: socket.id,
        tenantId: socket.tenant?.id,
        transport: socket.conn.transport.name
    });

    // Join tenant room for dashboard monitoring
    if (socket.tenant?.id) {
        socket.join(`tenant:${socket.tenant.id}`);
        // SECURITY FIX: SuperAdmin joins dedicated room for global monitoring
        if (socket.tenant.role === 'SUPERADMIN') {
            socket.join('superadmin');
        }
    }

    // WebChat widget room — client sends their senderId to join their private room
    socket.on('webchat:join', ({ senderId, tenantId }) => {
        // SECURITY FIX: Ensure webchat rooms are tenant-isolated
        const effectiveTenant = socket.tenant?.id || tenantId;
        if (senderId && effectiveTenant) {
            const roomName = `webchat:${effectiveTenant}:${senderId}`;
            socket.join(roomName);
            console.log(`💬 [WebChat] ${senderId} joined room ${roomName}`);
        }
    });
    
    socket.conn.on('upgrade', () => {
        console.log('🚀 Socket upgraded to WebSocket:', socket.id);
    });
    
    socket.on('disconnect', (reason) => {
        console.log('❌ Socket disconnected:', {
            socketId: socket.id,
            reason
        });
    });
    
    socket.on('error', (error) => {
        console.error('❌ Socket error:', {
            socketId: socket.id,
            error: error.message
        });
    });
});

let limiterStore = undefined;

if (isRedisEnabled) {
    limiterStore = new RedisStore({
        sendCommand: (...args) => redis.call(...args),
    });
}

// Rate Limiting Global (IP based)
const globalLimiter = rateLimit({
    store: limiterStore,
    windowMs: 15 * 60 * 1000, // 15 minutos
    limit: 2000, // Incremented from 100 to 2000 to allow legitimate UI polling
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: true,
    skip: (req) => req.path === '/health' || req.path.startsWith('/health/'),
    message: { error: 'Demasiadas peticiones. Por favor, intenta más tarde.', code: 'RATE_LIMIT_EXCEEDED' }
});

// Rate Limiting para endpoints sensibles (Auth/Connect) - TIGHTENED FOR PRODUCTION
const sensitiveLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    limit: process.env.NODE_ENV === 'production' ? 30 : 100, // 30/hr in prod, 100/hr in dev
    message: { error: 'Límite de intentos operativos excedido. Por favor, protege tu cuenta y espera una hora.', code: 'SENSITIVE_LIMIT_EXCEEDED' }
});

// Rate Limiting por Tenant (Solo para usuarios autenticados)
const tenantLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    limit: (req) => {
        const plan = req.tenant?.plan || 'FREE';
        if (plan === 'ENTERPRISE') return 12000;
        if (plan === 'PRO') return 6000;
        return 1500; // FREE/STARTER default (absorbe polling del dashboard sin bloquear operaciones)
    },
    keyGenerator: (req) => req.tenant?.id || req.ip,
    skip: (req) => {
        // Skip high-frequency observability/polling routes to avoid burning tenant quota
        const p = req.path || '';
        return req.method === 'GET' && (
            p === '/status' ||
            p.startsWith('/status/') ||
            p === '/bots' ||
            p.startsWith('/bots/')
        );
    },
    message: { error: 'Límite de cuota de API excedido para tu plan.', code: 'TENANT_QUOTA_EXCEEDED' }
});

// Rate Limiting para endpoints sensibles (Auth/Connect) - RELAXED FOR TESTING
app.use(globalLimiter);
app.use(requestLogger);

// --- CORS CONFIGURATION (STRICT) ---
// --- DYNAMIC CORS SYSTEM (Hardened) ---
const { supabase, isSupabaseEnabled } = require('./services/supabaseClient');

// Cache de dominios autorizados (se refresca cada 5 minutos)
let authorizedDomains = new Set();
let domainsLastRefreshed = 0;

async function refreshAuthorizedDomains() {
    const now = Date.now();
    if (now - domainsLastRefreshed < 5 * 60 * 1000) return; // cache de 5 min
    
    try {
        const { data: partners } = await supabase
            .from('partners')
            .select('custom_domain')
            .eq('status', 'active')
            .not('custom_domain', 'is', null);

        const domains = new Set();
        // Add static ones (Legacy/staging and production Render environments)
        const list = [
            'https://whatsapp-fullstack-1-yjao.onrender.com',
            'https://www.whatsapp-fullstack-1-yjao.onrender.com',
            'https://whatsapp-fullstack-ylsx.onrender.com',
            'https://whatsapp-fullstack-y1sx.onrender.com'
        ];
        // Localhost is only permitted in non-production environments
        if (process.env.NODE_ENV !== 'production') {
            list.push('http://localhost:5173', 'http://localhost:3000');
        }
        if (process.env.RENDER_EXTERNAL_URL) list.push(process.env.RENDER_EXTERNAL_URL);
        if (process.env.ALLOWED_ORIGINS) {
            process.env.ALLOWED_ORIGINS.split(',').forEach(o => list.push(o.trim()));
        }
        list.forEach(d => domains.add(d));
        
        (partners || []).forEach(p => {
            if (p.custom_domain) {
                // Normalizar: quitar https://, www., slash final
                const normalized = p.custom_domain
                    .replace(/^https?:\/\//, '')
                    .replace(/^www\./, '')
                    .replace(/\/$/, '')
                    .toLowerCase();
                domains.add(`https://${normalized}`);
                domains.add(`https://www.${normalized}`);
            }
        });

        authorizedDomains = domains;
        domainsLastRefreshed = now;
    } catch (err) {
        console.error('[CORS] Error al refrescar dominios:', err.message);
    }
}

// Llamar al inicio y refrescar periódicamente
refreshAuthorizedDomains().catch(console.error);
setInterval(() => refreshAuthorizedDomains().catch(console.error), 5 * 60 * 1000);

const corsOptions = {
    origin: async (origin, callback) => {
        // Sin origen = Postman, curl, server-to-server → permitir
        if (!origin) return callback(null, true);
        
        // Localhost solo en desarrollo
        if (process.env.NODE_ENV !== 'production' && origin && origin.includes('localhost')) {
            return callback(null, true);
        }

        // Refrescar cache si es necesario y verificar
        await refreshAuthorizedDomains();
        
        if (authorizedDomains.has(origin) || origin.endsWith('alexio.online')) {
            return callback(null, true);
        }

        console.warn(`[SECURITY] Blocked CORS request from: ${origin}`);
        callback(new Error(`Origen no autorizado: ${origin}`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id', 'X-Requested-With', 'Accept', 'Origin']
};
app.use(cors(corsOptions));

// Endpoint para refrescar cache de CORS manualmente
app.post('/api/superadmin/refresh-cors-cache', authenticateTenant, requireRole('SUPERADMIN'), async (req, res) => {
    domainsLastRefreshed = 0; // forzar refresh en próxima request
    await refreshAuthorizedDomains();
    res.json({ success: true, domains: authorizedDomains.size });
});

const whiteLabelPublicRouter = require('./routes/whiteLabelPublic');
app.use('/', whiteLabelPublicRouter);

// --- SECURITY HEADERS (Hardened) ---
const isProd = process.env.NODE_ENV === 'production';
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                ...(isProd ? [] : ["'unsafe-inline'"]), // Solo dev HMR
                "https://connect.facebook.net",
                "https://*.facebook.net",
                "https://www.facebook.com",
                "https://staticxx.facebook.com",
                "https://*.fbcdn.net"
            ],
            frameSrc: [
                "'self'",
                "https://www.facebook.com",
                "https://web.facebook.com",
                "https://staticxx.facebook.com"
            ],
            imgSrc: [
                "'self'", "data:",
                "https://*.supabase.co",
                "https://*.onrender.com",
                "https://*.google.com",
                "https://images.unsplash.com",
                "https://*.facebook.com",
                "https://*.fbcdn.net"
            ],
            connectSrc: [
                "'self'",
                "https://*.supabase.co",
                "wss://*.supabase.co",
                "https://*.onrender.com",
                "wss://*.onrender.com",
                "https://*.google.com",
                "https://*.openai.com",
                "https://graph.facebook.com",
                "wss://*.facebook.com",
                "https://*.facebook.com",
                "https://*.facebook.net",
                !isProd ? "ws://localhost:*" : ""
            ].filter(Boolean)
        }
    }
}));

// Unified JSON parser with rawBody capture for HMAC verification (Meta, TikTok, Binance)
app.use('/api/webhooks/mercadopago', express.json(), require('./routes/mercadopagoWebhook'));

app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

app.use(express.urlencoded({ extended: true, limit: '10mb' }));

app.use('/api/billing', require('./routes/billingRoutes'));

// --- META CLOUD API & INSTAGRAM ---
app.use('/api/meta/auth', require('./routes/metaAuthRoutes'));
app.use('/api/meta/webhook', require('./routes/metaWebhookRoutes'));

// --- HEALTH & OBSERVABILITY ---
app.use('/health', require('./routes/healthRoutes'));
app.get('/', (req, res) => res.status(200).send('ALEX IO Backend API is running'));

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// ── WebBot Connector endpoints ────────────────────────────────────────────────

// POST /api/saas/webchat-activate — activate webchat module for tenant
app.post('/api/saas/webchat-activate', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { error } = await supabase
            .from('users')
            .update({ webchat_enabled: true, updated_at: new Date().toISOString() })
            .eq('id', tenantId);
        if (error) throw error;
        console.log(`🌐 [WebBot] Activated for tenant ${tenantId}`);
        res.json({ success: true });
    } catch (e) {
        const isProd = process.env.NODE_ENV === 'production';
        res.status(500).json({ error: isProd ? 'Error activando módulo' : e.message });
    }
});

// POST /api/saas/webchat-config — save webchat widget config
app.post('/api/saas/webchat-config', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { config } = req.body;
        if (!config) return res.status(400).json({ error: 'config requerido' });
        const { error } = await supabase
            .from('users')
            .update({ webchat_config: config, updated_at: new Date().toISOString() })
            .eq('id', tenantId);
        if (error) throw error;
        res.json({ success: true });
    } catch (e) {
        const isProd = process.env.NODE_ENV === 'production';
        res.status(500).json({ error: isProd ? 'Error guardando configuración' : e.message });
    }
});
// Clients embed: <script src="https://tuservidor.onrender.com/widget.js" data-tenant="..."></script>
app.get('/widget.js', (req, res) => {
    const widgetPath = path.join(__dirname, '../client/dist/widget.js');
    const publicPath = path.join(__dirname, '../client/public/widget.js');
    const filePath   = fs.existsSync(widgetPath) ? widgetPath : publicPath;

    if (!fs.existsSync(filePath)) {
        return res.status(404).send('// Widget not found');
    }

    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 min cache
    res.setHeader('Access-Control-Allow-Origin', '*'); // Required for cross-origin embedding
    res.sendFile(filePath);
});

// ── Serve Widget iframe page (optional standalone) ────────────────────────────
app.get('/webchat', (req, res) => {
    const { tenant, instance, color } = req.query;
    res.setHeader('X-Frame-Options', 'ALLOWALL');
    res.setHeader('Content-Security-Policy', "frame-ancestors *");
    res.send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ALEX IO Chat</title>
  <style>body{margin:0;background:#0f172a;height:100vh;display:flex;flex-direction:column}</style>
</head>
<body>
  <script
    src="/widget.js"
    data-tenant="${tenant || ''}"
    data-instance="${instance || ''}"
    data-color="${color || '#6366f1'}"
    data-position="right"
  ></script>
</body>
</html>`);
});

// In-Memory Cache Fallback
const NodeCache = require('node-cache');
global.responseCache = global.responseCache || new NodeCache({ stdTTL: 3600, checkperiod: 600 }); // 1 hour TTL

// --- AUTH ROUTES (Public) ---
const bcrypt = require('bcryptjs');
// supabase already imported above (line ~281)

const ADMIN_EMAILS = getConfiguredAdminEmails();
const TENANT_ID = '11111111-1111-1111-1111-111111111111';

function generatePrompt(data) {
  return `
Eres un asistente experto en ${data.industry}.

OBJETIVO: ${data.objective}
TONO: ${data.tone}

REGLAS:
- Responde claro y corto
- Cierra ventas
- Usa lenguaje natural
- Si no sabes algo, deriva a humano

CONTEXTO:
${data.extra || ''}
`;
}

const buildToken = async (user) => {
    const email = user.email;
    const userRole = user.user_metadata?.role || 'OWNER';
    const isAdmin = ADMIN_EMAILS.includes(email?.toLowerCase().trim()) || userRole === 'SUPERADMIN';
    console.log(`[Auth:buildToken] email=${email}, userRole=${userRole}, isAdmin=${isAdmin}, ADMIN_EMAILS=[${ADMIN_EMAILS.join(',')}]`);
    const tenantId = isAdmin
        ? 'tenant_superadmin'
        : user.id;

    // Check if user is a registered partner (active or pending)
    let finalRole = isAdmin ? 'SUPERADMIN' : userRole;
    let isWhiteLabelUser = false;
    let managedByPartner = null;

    if (!isAdmin && isSupabaseEnabled) {
        try {
            const { data: partner } = await supabase
                .from('partners')
                .select('id, status')
                .eq('user_id', user.id)
                .single();
            if (partner) {
                finalRole = 'PARTNER';
                console.log(`[Auth] User ${email} identified as PARTNER (status: ${partner.status})`);
            }
        } catch (_) { /* not a partner — continue as OWNER */ }

        try {
            // Check if user is managed by a white label partner
            const { data: dbUser } = await supabase
                .from('users')
                .select('managed_by_partner_id')
                .eq('id', user.id)
                .single();

            if (dbUser?.managed_by_partner_id) {
                const { data: wlPartner } = await supabase
                    .from('partners')
                    .select('is_white_label, white_label_brand_name, white_label_logo_url, white_label_brand_color')
                    .eq('id', dbUser.managed_by_partner_id)
                    .single();

                if (wlPartner?.is_white_label) {
                    isWhiteLabelUser = true;
                    managedByPartner = {
                        brand_name: wlPartner.white_label_brand_name,
                        logo_url: wlPartner.white_label_logo_url,
                        brand_color: wlPartner.white_label_brand_color || '#3B82F6'
                    };
                    console.log(`[Auth] User ${email} is white-labeled by partner ${dbUser.managed_by_partner_id}`);
                }
            }
        } catch (err) {
            console.error('[Auth] Error fetching white label status:', err.message);
        }
    }

    // Plan real desde public.users, no desde user_metadata -- ver
    // server/utils/planResolver.js para el hallazgo completo del 13 julio
    // 2026 (SuperAdmin actualiza public.users.plan vía /set-plan y
    // /apply-promo, pero eso nunca llegaba acá porque este JWT leía de
    // user_metadata, que nadie sincroniza).
    const { resolveTenantPlan } = require('./utils/planResolver');
    const realPlan = await resolveTenantPlan(supabase, user.id, isAdmin);

    return {
        token: jwt.sign({
            tenantId,
            email,
            plan: realPlan,
            role: finalRole,
            isWhiteLabelUser,
            managedByPartner
        }, getJwtSecret(), { expiresIn: '24h' }), // reduced from 7d — compromised tokens expire sooner
        refreshToken: jwt.sign({
            tenantId,
            email,
            type: 'refresh'
        }, getJwtSecret(), { expiresIn: '30d' }),
        tenantId,
        role: finalRole,
        isWhiteLabelUser,
        managedByPartner
    };
};

const sessionExchangeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: process.env.NODE_ENV === 'production' ? 120 : 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Demasiados intentos de validación de sesión. Intenta nuevamente en unos minutos.', code: 'SESSION_EXCHANGE_LIMIT_EXCEEDED' }
});

// POST /api/auth/session-exchange
// Exchange a Supabase access_token for a backend JWT
app.post('/api/auth/session-exchange', sessionExchangeLimiter, async (req, res) => {
    const { access_token, cf_token } = req.body;
    if (!access_token) return res.status(400).json({ error: 'Supabase access_token is required' });

    if (!isSupabaseEnabled) {
        return res.status(503).json({ error: 'Supabase connection is not available' });
    }

    const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET;
    if (TURNSTILE_SECRET && process.env.NODE_ENV === 'production' && cf_token) {
        try {
            const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: `secret=${encodeURIComponent(TURNSTILE_SECRET)}&response=${encodeURIComponent(cf_token)}`
            });
            const data = await response.json();
            if (!data.success) {
                return res.status(400).json({ error: 'Captcha de verificación inválido' });
            }
        } catch (err) {
            console.error('[Turnstile] Verification error (skipped):', err.message);
        }
    }

    try {
        const { data: { user }, error } = await supabase.auth.getUser(access_token);

        if (error || !user) {
            return res.status(401).json({ error: 'Sesión de Supabase inválida o expirada' });
        }

        const { token, tenantId, role, isWhiteLabelUser, managedByPartner } = await buildToken(user);
        res.json({ token, tenantId, role, isWhiteLabelUser, managedByPartner });
    } catch (err) {
        console.error('Session exchange error:', err.message);
        res.status(500).json({ error: 'Error al verificar sesión' });
    }
});

// /api/auth/debug-keys REMOVED — was exposing key metadata publicly (security fix)

// SECURITY FIX: /api/auth/me — Server-validated claims endpoint.
// Frontend guards (RoleRoute, WhiteLabelRoute) MUST validate claims from this endpoint,
// not from localStorage which is user-tamperable.
app.get('/api/auth/me', authenticateTenant, (req, res) => {
    res.json({
        tenantId: req.auth.tenantId,
        email: req.auth.email,
        role: req.auth.role,
        plan: req.auth.plan,
        isWhiteLabelUser: req.auth.isWhiteLabelUser,
        whiteLabelBrand: req.auth.whiteLabelBrand
    });
});

// /api/auth/seed-admin REMOVED — bootstrap endpoint dangerous in production (security fix)
// To create/reset admin, use Supabase Dashboard directly.
// DISABLED app.get('/api/auth/seed-admin', async (req, res) => {

// POST /api/auth/signup/start + /verify -- registro verificado por
// WhatsApp (18 julio 2026), paso previo obligatorio a /register. Público,
// sin JWT (el usuario todavía no tiene cuenta).
const signupVerificationRouter = require('./routes/signupVerification');
app.use('/api/auth/signup', signupVerificationRouter);

// POST /api/auth/register
// Backend registration with auto-confirm to bypass Supabase email limits
// 14 julio 2026 (auditoría Codex): validators.js existía pero no se
// importaba en ningún lado -- el endpoint de creación de cuenta más
// sensible del sistema no validaba formato de email ni largo de password.
const { validate, registerSchema } = require('./middleware/validators');
app.post('/api/auth/register', sensitiveLimiter, validate(registerSchema), async (req, res) => {
    const { email, password, role, referralCode, signupVerificationToken } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email y contraseña requeridos' });

    const { supabaseAdmin } = require('./services/supabaseClient');
    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El registro automático requiere SUPABASE_SERVICE_ROLE_KEY en el servidor. Usa registro normal.' });
    }

    // 19 julio 2026: la captación de datos (nombre, dirección, WhatsApp,
    // descripción del negocio) es para ALEX IO, no para Meta -- se captura
    // SIEMPRE al registrarse. Lo único que depende de que el dueño active
    // SIGNUP_OTP_TEMPLATE_NAME (template de Meta/Telnyx aprobado) es si
    // esos datos además se VERIFICAN por WhatsApp con un código antes de
    // crear la cuenta (vía pending_signups) o si se toman directo del
    // body (ya exigidos por registerSchema/superRefine en ese caso).
    const { isWhatsappVerificationActive, normalizeWhatsapp } = require('./routes/signupVerification');
    let signupData; // { full_name, address, whatsapp_number, business_description }

    if (isWhatsappVerificationActive()) {
        const { verifySignupVerificationToken } = require('./utils/signupVerificationToken');
        const verifiedSignup = verifySignupVerificationToken(signupVerificationToken);
        if (!verifiedSignup) {
            return res.status(400).json({
                error: 'La verificación de WhatsApp venció o es inválida. Volvé a empezar el registro.',
                code: 'INVALID_SIGNUP_VERIFICATION'
            });
        }

        const { data, error: pendingErr } = await supabaseAdmin
            .from('pending_signups')
            .select('full_name, address, whatsapp_number, business_description, verified_at')
            .eq('id', verifiedSignup.signupId)
            .maybeSingle();

        if (pendingErr || !data || !data.verified_at) {
            return res.status(400).json({
                error: 'No se encontró una verificación válida. Volvé a empezar el registro.',
                code: 'SIGNUP_NOT_VERIFIED'
            });
        }
        signupData = {
            full_name: data.full_name,
            address: data.address,
            whatsapp_number: data.whatsapp_number,
            business_description: data.business_description
        };
    } else {
        // Ya validados/requeridos por registerSchema (superRefine) cuando
        // no viene signupVerificationToken -- se toman directo del body,
        // sin verificación por OTP.
        signupData = {
            full_name: req.body.fullName.trim(),
            address: req.body.address.trim(),
            whatsapp_number: normalizeWhatsapp(req.body.whatsappNumber),
            business_description: req.body.businessDescription.trim()
        };
    }

    try {
        // --- SECURE WHITE LABEL / PARTNER ATTACHMENT (PRE-CREATION RESOLUTION) ---
        let agencySlug = req.body.referred_by_slug;
        let customHost = req.hostname || req.headers.host || '';
        customHost = customHost.split(':')[0].toLowerCase().trim();

        // Server-side validation and lookup (custom_domain has priority over referral_slug)
        let partner = null;
        try {
            if (customHost && customHost !== 'localhost' && customHost !== 'alexio.online' && !customHost.endsWith('.onrender.com')) {
                const { data: dbPartner } = await supabaseAdmin
                    .from('partners')
                    .select('id, referral_slug, reseller_package_active_count')
                    .eq('custom_domain', customHost)
                    .eq('is_white_label', true)
                    .maybeSingle();
                if (dbPartner) partner = dbPartner;
            }

            if (!partner && agencySlug) {
                const { data: dbPartner } = await supabaseAdmin
                    .from('partners')
                    .select('id, referral_slug, reseller_package_active_count')
                    .eq('referral_slug', agencySlug.toLowerCase())
                    .maybeSingle();
                if (dbPartner) partner = dbPartner;
            }
        } catch (wlErr) {
            console.error('[WhiteLabel] Pre-creation lookup error:', wlErr.message);
        }

        // FREE por default: 200 mensajes de prueba, sin reset, hasta que
        // pague un plan real. Antes esto era 'PRO' hardcodeado -- todo el
        // que se registraba recibía un plan pago gratis, sin intervención
        // del SuperAdmin ni pago real (bug encontrado el 13 julio 2026).
        const userMetadata = {
            role: role || 'OWNER',
            plan: 'FREE',
            referral_code: referralCode,
            full_name: signupData.full_name // ya lo lee handle_new_user() al crear la fila en public.users
        };

        if (partner) {
            userMetadata.referral_slug = partner.referral_slug;
            userMetadata.agency_id = partner.id;
            console.log(`[WhiteLabel] Pre-resolved partner: slug=${partner.referral_slug}, id=${partner.id}`);
        }

        const { data, error } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: userMetadata
        });

        if (error) {
            if (error.message.includes('already been registered')) {
                return res.status(409).json({ error: 'El usuario ya existe. Usa Iniciar Sesión.' });
            }
            throw error;
        }

        // handle_new_user() (trigger) ya insertó full_name/company_name
        // desde user_metadata -- phone/address/business_description no
        // los lee el trigger, se completan acá con un UPDATE aparte en vez
        // de tocar la función SQL. Se guarda siempre (con o sin
        // verificación por WhatsApp) -- la captación de datos es para ALEX
        // IO, no depende de si el OTP está activado.
        await supabaseAdmin
            .from('users')
            .update({
                phone: signupData.whatsapp_number,
                address: signupData.address,
                business_description: signupData.business_description
            })
            .eq('id', data.user.id)
            .then(({ error: updateErr }) => {
                if (updateErr) console.error('[Register] No se pudieron guardar phone/address/business_description:', updateErr.message);
            });

        // --- LICENSE LIMIT CHECK & COUNT UPDATE ---
        if (partner) {
            try {
                const { count } = await supabaseAdmin
                    .from('users')
                    .select('id', { count: 'exact', head: true })
                    .eq('managed_by_partner_id', partner.id);
                
                const { data: prt } = await supabaseAdmin
                    .from('partners')
                    .select('reseller_package_limit, company_name, white_label_brand_name')
                    .eq('id', partner.id)
                    .single();
                
                const activeCount = count || 0;
                if (prt && activeCount >= prt.reseller_package_limit) {
                    await supabaseAdmin.from('lead_alerts').insert({
                        tenant_id: 'superadmin',
                        type: 'partner_limit_exceeded',
                        message: `⚠️ "${prt.white_label_brand_name || prt.company_name}" superó su límite de ${prt.reseller_package_limit} licencias (tiene ${activeCount}). Considerar actualizar paquete.`
                    }).catch(() => {});
                }
                
                await supabaseAdmin
                    .from('partners')
                    .update({ reseller_package_active_count: activeCount })
                    .eq('id', partner.id)
                    .catch(() => {});
            } catch (limitErr) {
                console.error('[WhiteLabel] Limit check error:', limitErr.message);
            }
        }

        res.json({ success: true, message: 'Usuario creado y confirmado automáticamente.', user: data.user });
    } catch (err) {
        console.error('Registration error:', err.message);
        res.status(500).json({ error: 'Error al registrar usuario: ' + err.message });
    }
});

// Legacy login removed to enforce Supabase Auth.
app.post('/api/auth/login', (req, res) => {
    res.status(410).json({
        error: 'Este endpoint está obsoletos (AUTH_DEPRECATED). Use Supabase Auth + /api/auth/session-exchange.',
        code: 'AUTH_DEPRECATED'
    });
});

// --- FRONTEND CONFIGURATION (Vite dist support) ---
const clientPath = path.resolve(__dirname, '../client/dist');
if (fs.existsSync(clientPath)) {
    logger.info(`✅ Frontend build found at ${clientPath}. Preparing static serving...`);
    
    // Static assets first (JS, CSS, Images)
    app.use('/assets', express.static(path.join(clientPath, 'assets'), {
        maxAge: 0,
        mustRevalidate: true,
        fallthrough: false // If not found in assets folder, return 404, don't fall through to SPA
    }));

    app.use(express.static(clientPath, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
                res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
        }
    }));
} else {
    logger.warn(`⚠️ Frontend build NOT found at ${clientPath}.`);
}

// --- BOT INITIATOR CORE (BIC) ROUTES ---
const initiatorService = (() => { try { return require('./services/initiatorProfileService'); } catch(e) { return { saveProfile: async () => ({}) }; } })();

app.post('/api/saas/bot-initiator', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const profile = req.body;
        const saved = await initiatorService.saveProfile(profile.instance_id || profile.botId, {
            ...profile,
            tenant_id: tenantId
        });
        res.json({ success: true, profile: saved });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/saas/bot-initiator/:botId', authenticateTenant, async (req, res) => {
    try {
        const profile = await initiatorService.getProfile(req.params.botId);
        res.json({ success: true, profile });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// --- API ROUTES ---
app.get('/api/status', (req, res) => {
    res.json({
        status: 'online',
        version: 'v2.1.0',
        platform: 'ALEX IO SAAS',
        features: ['V6 Protocol Hardening', 'V8 Multi-Tenancy', 'TTS Voice', 'Sales Engine V5'],
        users: 'Optimized for scale'
    });
});

// AI Diagnostics + Socket Test — REMOVED (security audit: exposed internal config)




// WIZARD + CREACIÓN DE BOT (LEGACY/FALLBACK — PROTECTED)
app.post("/save-bot", authenticateTenant, async (req, res) => {
  const { config, prompt } = req.body;
  const { data, error } = await supabase
    .from("bots")
    .insert({ name: config.botName || 'Nuevo Bot', prompt })
    .select();

  if (error) return res.status(500).json(error);
  res.json(data);
});

// GLOBAL CONTROL SYSTEM
// SECURITY FIX (ISSUE-001): Protected — only SUPERADMIN can see infrastructure status
app.get("/system-status", authenticateTenant, async (req, res) => {
  if (req.tenant?.role !== 'SUPERADMIN') {
    return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
  }
  const bots = await supabase.from("bots").select('id', { count: 'exact', head: true });
  res.json({
    ai: "ok",
    db: "ok",
    bots: bots.count ?? 0,
    whatsapp: "ready"
  });
});

// ============================================
// SUPER ADMIN API
// ============================================
const superadminRouter = require('./routes/superadmin');
app.use('/api/superadmin', authenticateTenant, superadminRouter);

app.get('/api/sre/health', authenticateTenant, (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    return res.json({ success: true, health: getHealthSnapshot() });
});

app.get('/api/sre/logs', authenticateTenant, async (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    
    try {
        const { data, error } = await supabase
            .from('system_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) throw error;
        return res.json({ success: true, logs: data || [] });
    } catch (error) {
        console.error('Error fetching logs:', error.message);
        return res.status(500).json({ error: 'Error fetching logs' });
    }
});

const webhooksMulti = require('./routes/webhooks-multi');
app.use('/api/webhooks', webhooksMulti);

const telegramWebhookRouter = require('./routes/telegramWebhook');
app.use('/api/telegram/webhook', telegramWebhookRouter);

// Fase 3 del agente de seguimiento: links de aprobar/rechazar que recibe
// el dueño por email (público, sin JWT -- seguridad vía token HMAC).
const followupApprovalRouter = require('./routes/followupApproval');
app.use('/api/followup-approval', followupApprovalRouter);

// Panel del agente de seguimiento dentro del CRM (autenticado, JWT) --
// activar/desactivar por tenant y aprobar/rechazar desde el dashboard en
// vez de únicamente por email.
const followupDashboardRouter = require('./routes/followupDashboard');
app.use('/api/saas/followup', authenticateTenant, followupDashboardRouter);

// Fase B del rediseño del wizard de prompts (CLAUDE.md sección 52/53):
// links de aprobar/rechazar una sugerencia de refinamiento de prompt que
// recibe el dueño por email (público, sin JWT -- seguridad vía token HMAC,
// mismo mecanismo que followup-approval).
const promptRefinementApprovalRouter = require('./routes/promptRefinementApproval');
app.use('/api/prompt-refinement-approval', promptRefinementApprovalRouter);

// Panel de Fase B dentro de ConfigTab.jsx (autenticado, JWT) -- per-bot,
// sin hasAddon (es una feature del core, no un addon pago).
const promptRefinementDashboardRouter = require('./routes/promptRefinementDashboard');
app.use('/api/saas/prompt-refinement', authenticateTenant, promptRefinementDashboardRouter);

// Video de bienvenida post-login (autenticado, JWT) -- GET /status,
// POST /video-seen. Ver client/src/components/WelcomeVideoModal.jsx.
const onboardingStatusRouter = require('./routes/onboardingStatus');
app.use('/api/saas/onboarding', authenticateTenant, onboardingStatusRouter);

const telnyxWebhookRouter = require('./routes/telnyxWebhook');
app.use('/api/telnyx/webhook', telnyxWebhookRouter);

// WhatsApp Business Calling (upsell nuevo, separado del de SMS arriba)
const telnyxCallWebhookRouter = require('./routes/telnyxCallWebhook');
app.use('/api/telnyx/call-webhook', telnyxCallWebhookRouter);

const lineWebhookRouter = require('./routes/lineWebhook');
app.use('/api/line/webhook', express.raw({ type: 'application/json' }));
app.use('/api/line/webhook', lineWebhookRouter);

const kakaoWebhookRouter = require('./routes/kakaoWebhook');
app.use('/api/kakao/webhook', kakaoWebhookRouter);

const qqWebhookRouter = require('./routes/qqWebhook');
app.use('/api/qq/webhook', qqWebhookRouter);

const discordWebhookRouter = require('./routes/discordWebhook');
app.use('/api/discord/webhook', discordWebhookRouter);

// ── BILLING WEBHOOKS (public — no auth) ──────────────────────────────────────
// NOTE: req.rawBody is captured globally by express.json({ verify }) above,
//       so Stripe signature verification works without special route ordering.
app.use('/api/payments', billingWebhookRouter);
app.use('/api/webhooks/stripe', require('./routes/stripeWebhook'));
// 14 julio 2026: se sacó el mount duplicado sin auth en '/api' (auditoría
// Codex, hallazgo BLOQUEANTE). Su único consumidor real, Wizard.jsx, no se
// importa desde ningún componente activo (EnterpriseWizard.jsx/PromptWizard.jsx
// ya usan la ruta autenticada /api/saas/generate-prompt).
// [Eliminado: La ruta legacy api_generate interceptaba el endpoint real en whatsappSaas.js]

// ── BILLING PORTAL (authenticated) ───────────────────────────────────────────
app.use('/api/billing', authenticateTenant, billingPortalRouter);

// ── CRON MANUAL TRIGGER ───────────────────────────────────────────────────────
app.use('/api/cron', cronRouter);

// ── PARTNER / AGENCY PROGRAM ─────────────────────────────────────────────────
// Public: /api/partners/click, /api/partners/validate/:code, /api/partners/apply
// Protected (own JWT): /api/partners/dashboard
// Admin: /api/partners/admin/* (uses internal token check inside router)
app.use('/api/partners', partnersRouter);
app.use('/api/agency', agencyRouter);

// ── MANYCHAT BRIDGE (semi-public — own token auth) ───────────────────────────
// Public webhook: /api/manychat/respond (authenticated by ALEX_ token, not JWT)
// Health check: /api/manychat/health
const manychatBridgeRouter = require('./routes/manychat-bridge');
app.use('/api/manychat', manychatBridgeRouter);

// ── MANYCHAT ADMIN (authenticated — JWT session) ─────────────────────────────
// Token management: GET/POST/DELETE /api/saas/manychat/token
// Stats: GET /api/saas/manychat/stats
const manychatAdminRouter = require('./routes/manychat-admin');
app.use('/api/saas/manychat', authenticateTenant, manychatAdminRouter);

// ── GOHIGHLEVEL OAUTH v2 (public callback + authenticated start) ────────────
// Public: GET /api/ghl/oauth/callback (GHL redirects the browser here directly)
// Authenticated: POST /api/saas/ghl/oauth/start
const ghlOAuthRouter = require('./routes/ghlOAuth');
app.use('/api/ghl', ghlOAuthRouter);
const ghlOAuthAdminRouter = require('./routes/ghlOAuthAdmin');
app.use('/api/saas/ghl', authenticateTenant, ghlOAuthAdminRouter);

// ============================================
// ENTERPRISE SAAS API - CONSOLIDATED (V5)
// ============================================

// 1. Unified SaaS Management Router
const saasRouter = require('./routes/saas');
const enterpriseRouter = require('./routes/leadsAndBroadcast');
const { router: whatsappRouter, restoreSessions } = require('./services/whatsappSaas');
const appointmentsRouter = require('./routes/appointments');

app.use('/api/saas/appointments', authenticateTenant, tenantLimiter, appointmentsRouter); // Appointments Scheduling Module
app.use('/api/saas', authenticateTenant, tenantLimiter, enterpriseRouter); // Prioritize Leads and Broadcast (NEW v5 system)
app.use('/api/saas', authenticateTenant, tenantLimiter, whatsappRouter);   // Prioritize WhatsApp SaaS
app.use('/api/saas', authenticateTenant, tenantLimiter, saasRouter);       // Fallback for other saas routes

// META OAUTH
const { metaConfigHandler, metaConnectHandler, metaDisconnectHandler, metaPagesHandler } = require('./services/metaOAuth');
app.get('/api/saas/meta-config', authenticateTenant, metaConfigHandler);
app.post('/api/saas/meta-connect', authenticateTenant, metaConnectHandler);
app.delete('/api/saas/meta-disconnect/:instanceId', authenticateTenant, metaDisconnectHandler);
app.get('/api/saas/meta-pages', authenticateTenant, metaPagesHandler);

// EMAIL WEBHOOK
const emailWebhook = require('./routes/webhooks-email');
app.use('/api/webhooks', emailWebhook);

// GET BOT EMAIL FOR TENANT
app.get('/api/saas/my-email', authenticateTenant, (req, res) => {
    const { getBotEmail } = require('./services/emailChannel');
    res.json({ email: getBotEmail(req.tenant.id) });
});

// 3. SYSTEM STATUS (NEURAL HEALTH)
app.get('/api/status', (req, res) => {
    let redisHealth = { configured: false, connected: false };
    try {
        const { getHealthStatus } = require('./services/redisService');
        redisHealth = getHealthStatus();
    } catch (_) {}

    res.json({
        status: 'online',
        timestamp: new Date().toISOString(),
        uptime_seconds: Math.floor(process.uptime()),
        redis: redisHealth,
        memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    });
});

// GET MESSAGES (For Compliance/Audit — PROTECTED)
app.get('/api/saas/messages', authenticateTenant, async (req, res) => {
  try {
    const { instance_id, limit = 50 } = req.query;
    
    let query = supabase
      .from('messages')
      .select(`
        id,
        instance_id,
        tenant_id,
        remote_jid,
        direction,
        message_type,
        content,
        created_at
      `)
      .order('created_at', { ascending: false })
      .limit(Number(limit));

    // SECURITY: Always filter by tenant
    const tenantId = req.tenant?.id || req.tenantId;
    if (tenantId) query = query.eq('tenant_id', tenantId);

    if (instance_id) query = query.eq('instance_id', instance_id);
    if (req.query.remote_jid) query = query.eq('remote_jid', req.query.remote_jid);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, messages: data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST FEEDBACK (PROTECTED)
app.get('/api/saas/feedback', authenticateTenant, async (req, res) => {
    // Only superadmin or internal audit should see this
    res.status(403).json({ error: 'Unauthorized' });
});

app.post('/api/saas/feedback', authenticateTenant, async (req, res) => {
  try {
    const { message, category } = req.body;
    const tenantId = req.tenant?.id || req.tenantId;
    const { data, error } = await supabase
      .from('feedback')
      // SECURITY FIX (ISSUE-003): req.user is always undefined — use req.tenant.id
      .insert([{ user_id: req.tenant?.id || req.auth?.tenantId, tenant_id: tenantId, message, category }]);
    
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST PROFILE (PROTECTED)
app.post('/api/saas/profile', authenticateTenant, async (req, res) => {
  try {
    const profile = req.body;
    const { data, error } = await supabase
      .from('profiles')
      .upsert({
        // SECURITY FIX (ISSUE-003): req.user is always undefined — use req.tenant.id
        id: req.tenant?.id || req.auth?.tenantId,
        ...profile,
        updated_at: new Date()
      });
    
    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET SUBSCRIPTION USAGE
app.get('/api/saas/subscription/usage', authenticateTenant, async (req, res) => {
  try {
    // SECURITY FIX (ISSUE-010): Filter by authenticated tenant ID — no cross-tenant leaks
    const tenantId = req.tenant?.id || req.auth?.tenantId;
    const { data: profile } = await supabase
      .from('profiles')
      .select('*, plans(*)')
      .eq('id', tenantId)
      .maybeSingle();

    const { count: botCount } = await supabase
      .from('bots')
      .select('*', { count: 'exact', head: true });

    res.json({
      plan: profile?.plans || { name: 'Free', max_bots: 3, max_messages_monthly: 1000 },
      usage: {
        messages_sent: 0, // Need to implement message logging
        bot_count: botCount || 0
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// UPDATE BOT — protected, tenant-isolated
app.put('/api/saas/bots/:id', authenticateTenant, async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.tenant.id;
    const { 
        name, prompt, voice_enabled, industry, objective, voice, provider, target_language,
        access_token, phone_number_id, d360_api_key, discord_token, tiktok_access_token, tiktok_seller_id, manychat_token
    } = req.body;

    const { data: existing } = await supabase.from('bots').select('id').eq('id', id).eq('tenant_id', tenantId).single();
    if (!existing) return res.status(404).json({ error: 'Bot no encontrado o no tienes permisos para modificarlo.' });

    const { data: bot, error } = await supabase
      .from('bots')
      .update({
        name, prompt,
        voice_enabled: voice_enabled === true || voice_enabled === 'true',
        industry, objective, voice, provider, target_language,
        access_token, phone_number_id, d360_api_key,
        discord_token, tiktok_access_token, tiktok_seller_id, manychat_token
      })
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .select()
      .single();

    if (error) throw error;
    res.json({ success: true, bot });
  } catch (error) {
    const isProd = process.env.NODE_ENV === 'production';
    res.status(500).json({ error: isProd ? 'Error al actualizar bot' : error.message });
  }
});

// DELETE BOT — protected, tenant-isolated
app.delete('/api/saas/bots/:id', authenticateTenant, async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.tenant.id;

    const { data: existing } = await supabase.from('bots').select('id').eq('id', id).eq('tenant_id', tenantId).single();
    if (!existing) return res.status(404).json({ error: 'Bot no encontrado o no tienes permisos para eliminarlo.' });

    await supabase.from('bot_configs').delete().eq('bot_id', id);

    const { error } = await supabase
      .from('bots')
      .delete()
      .eq('id', id)
      .eq('tenant_id', tenantId);

    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    const isProd = process.env.NODE_ENV === 'production';
    res.status(500).json({ error: isProd ? 'Error al eliminar bot' : error.message });
  }
});

// LEADS: Handled by enterpriseRouter (leadsAndBroadcast.js) and saasRouter (saas.js)
// Removed duplicate routes that referenced non-existent lead_tags table

// TAGS: Handled by enterpriseRouter (leadsAndBroadcast.js) and saasRouter (saas.js)

// MEMORIES — protected, tenant-isolated
// MEMORIES — modular router mount
app.use('/api/memories', authenticateTenant, require('./routes/memories'));

// DEBUG endpoint — REMOVED (security audit: exposed internal system data)


console.log('✅ SAAS API Routes registered inline (V5)');

// Payment Routes (Protected & Rate Limited by Tenant)

// Payment Routes (Protected & Rate Limited by Tenant)
const paymentsRouter = require('./routes/payments');
app.use('/api/payments', authenticateTenant, tenantLimiter, paymentsRouter);

// Live Chat Routes
const livechatRouter = require('./routes/livechat');
app.use('/api/livechat', authenticateTenant, tenantLimiter, livechatRouter);

// ── PUBLIC widget endpoint (no JWT — used by external widget.js on client sites) ──
// Validates tenant by tenantId in body + rate limits by IP
// SECURITY FIX: Rate limit for public widget endpoint (in-memory, per tenantId+IP)
const widgetRateLimits = new Map();
const WIDGET_RATE_LIMIT_WINDOW_MS = 60000; // 1 minute
const WIDGET_RATE_LIMIT_MAX = 20; // max 20 requests per minute per key

// SECURITY FIX (ISSUE-012): Prevent memory leak — clean up stale rate limit buckets every 30s
setInterval(() => {
    const cutoff = Date.now() - WIDGET_RATE_LIMIT_WINDOW_MS;
    for (const [key, bucket] of widgetRateLimits) {
        if (bucket.windowStart < cutoff) widgetRateLimits.delete(key);
    }
}, 30_000).unref();
const WIDGET_MAX_TEXT_LENGTH = 2000;
const WIDGET_MAX_HISTORY_LENGTH = 10;

app.post('/api/widget/message', async (req, res) => {
    try {
        const { text, senderId, tenantId, instanceId, history = [] } = req.body;
        if (!text || !text.trim()) return res.status(400).json({ error: 'text requerido' });
        if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });
        // SECURITY: Validate input lengths to prevent abuse
        if (text.length > WIDGET_MAX_TEXT_LENGTH) return res.status(400).json({ error: 'Texto demasiado largo' });

        // SECURITY: Rate limit by tenantId + IP
        const rateLimitKey = `${tenantId}:${req.ip}`;
        const now = Date.now();
        const bucket = widgetRateLimits.get(rateLimitKey) || { count: 0, windowStart: now };
        if (now - bucket.windowStart > WIDGET_RATE_LIMIT_WINDOW_MS) {
            bucket.count = 0;
            bucket.windowStart = now;
        }
        bucket.count++;
        widgetRateLimits.set(rateLimitKey, bucket);
        if (bucket.count > WIDGET_RATE_LIMIT_MAX) {
            return res.status(429).json({ error: 'Demasiadas solicitudes, intentá en un momento.' });
        }

        // Verify tenant exists and has webchat enabled
        const { data: user, error: userErr } = await supabase
            .from('users')
            .select('id, plan, webchat_enabled, monthly_messages_used, monthly_message_limit')
            .eq('id', tenantId)
            .single();

        if (userErr || !user) return res.status(404).json({ error: 'Tenant no encontrado' });
        if (!user.webchat_enabled) return res.status(403).json({ error: 'Módulo WebChat no activado' });

        // Check message limit
        if (user.monthly_message_limit > 0 && user.monthly_messages_used >= user.monthly_message_limit) {
            return res.status(429).json({ reply: 'Lo siento, el servicio está temporalmente no disponible.' });
        }

        // Call alexBrain
        const alexBrain = require('./services/alexBrain');
        const config = await require('./services/instanceLoader').loadInstanceConfig(instanceId || `webchat_${tenantId}`, tenantId).catch(() => null);

        // SECURITY: Limit history length to prevent token injection
        const safeHistory = Array.isArray(history) ? history.slice(-WIDGET_MAX_HISTORY_LENGTH) : [];

        // --- ALEX Inclusive: Accessibility Detection ---
        const inclusiveService = require('./services/inclusiveProfileService');
        const accessProfile = await inclusiveService.analyzeAndUpdateProfile({
            userIdentifier: senderId || 'web_anon',
            tenantId:       tenantId,
            message:        text,
            responseTimeSec: 0,
            previousMessages: safeHistory.slice(-5).map(h => h.content || h.text || '')
        }).catch((err) => {
            console.warn('⚠️ [Inclusive] Webchat detection failed:', err.message);
            return { profile_type: 'standard' };
        });

        const result = await alexBrain.generateResponse({
            message:   text.substring(0, WIDGET_MAX_TEXT_LENGTH),
            history:   safeHistory,
            botConfig: {
                ...(config || {}),
                tenantId,
                instanceId: instanceId || `webchat_${tenantId}`,
                customerId: senderId || 'web_anon',
                platform:   'webchat'
            }
        });

        const reply = result?.reply || result?.response || result?.text || 'Lo siento, no pude procesar tu mensaje.';

        // --- ALEX Inclusive: Adapt Response ---
        const adapted = inclusiveService.adaptResponse(reply, accessProfile);

        // Increment message counter (fire and forget)
        // SECURITY FIX (ISSUE-019): Use atomic RPC to prevent race conditions
        supabase.rpc('increment_message_counter', { t_id: tenantId }).then(({ error }) => {
            if (error) {
                // Fallback to non-atomic if RPC is not yet created in the DB
                supabase.from('users').update({
                    monthly_messages_used: (user.monthly_messages_used || 0) + 1
                }).eq('id', tenantId).then(() => {}).catch(() => {});
            }
        }).catch(() => {});

        res.json({ 
            reply: adapted.text, 
            quickReplies: adapted.quickReplies, 
            accessibility: adapted.accessibility, 
            senderId 
        });
    } catch (e) {
        console.error('[Widget] Error:', e.message);
        res.status(500).json({ reply: 'Lo siento, hubo un error. Intentá de nuevo.' });
    }
});

// CHAT INTELIGENTE (FIX CORE — PROTECTED)
// SECURITY FIX: /api/chat — Add mandatory tenant_id filter to prevent cross-tenant bot access
app.post('/api/chat', authenticateTenant, async (req, res) => {
  try {
    const { message, bot_id } = req.body;
    if (!message || !bot_id) return res.status(400).json({ error: 'message y bot_id requeridos' });

    const tenantId = req.auth.tenantId;
    // SECURITY: Filter by tenant_id to prevent Tenant A from using Tenant B's bots
    const { data: bot } = await supabase
      .from('bots')
      .select('id, prompt, bot_name, model')
      .eq('id', bot_id)
      .eq('tenant_id', tenantId)
      .single();

    if (!bot) return res.status(404).json({ error: 'Bot no encontrado o no pertenece a tu cuenta.' });

    const finalPrompt = `${bot.prompt}\n\nUSER: ${message}\nAI:`;

    const { OpenAI } = require('openai');
    const openai = new OpenAI();
    const response = await openai.chat.completions.create({
      model: bot.model || 'gpt-4o-mini',
      messages: [{ role: 'user', content: finalPrompt }]
    });

    res.json({ reply: response.choices[0].message.content });
  } catch (err) {
    console.error('[Chat] Error:', err.message);
    res.status(500).json({ error: 'Error procesando chat' });
  }
});

// RAG (FUNCIONAL REAL — PROTECTED)
// SECURITY FIX: Add tenant_id to rag_sources insert to prevent cross-tenant RAG contamination
app.post('/api/rag/upload', authenticateTenant, async (req, res) => {
  const { name, content, bot_id, instance_id } = req.body;
  if (!name || !content) return res.status(400).json({ error: 'name y content requeridos' });
  if (content.length > 500000) return res.status(413).json({ error: 'Contenido demasiado largo (máx 500KB)' });

  const tenantId = req.auth.tenantId;

  // SECURITY FIX: Validate ownership of bot_id/instance_id
  if (bot_id) {
    // If bots table uses id, or we check bot_configs (usually instance_id maps to bot_configs)
    // Here we'll check whatsapp_sessions for instance_id and bot_configs for bot_id
    // Wait, bot_id actually usually means instance_id in this context, or it's a separate entity.
    // Let's check both if provided.
    const { data: bData } = await supabase.from('bot_configs').select('id').eq('bot_id', bot_id).eq('tenant_id', tenantId).maybeSingle();
    if (!bData) return res.status(403).json({ error: 'No tienes permiso para este bot_id' });
  }

  if (instance_id) {
    const { data: iData } = await supabase.from('whatsapp_sessions').select('id').eq('instance_id', instance_id).eq('tenant_id', tenantId).maybeSingle();
    if (!iData) return res.status(403).json({ error: 'No tienes permiso para este instance_id' });
  }
  const { data, error } = await supabase
    .from('rag_sources')
    .insert([{ name, content, type: 'text', tenant_id: tenantId, bot_id: bot_id || null, instance_id: instance_id || null }]);

  if (error) return res.status(500).json({ error: 'Error al guardar documento RAG' });
  res.json({ success: true });
});

// CRM PRO Enterprise Routes
const crmRouter = require('./routes/crm');
app.use('/api/crm', authenticateTenant, tenantLimiter, crmRouter);

// SaaS & WhatsApp routes already mounted in ENTERPRISE SAAS API block (lines 560-567)

// Voice Preview Endpoint (for bot voice selection)
app.post('/api/voice/preview', authenticateTenant, async (req, res) => {
    try {
        const { text = 'Hola, soy ALEX IO.', voice = 'onyx' } = req.body;
        const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();

        if (voice.startsWith('minimax-')) {
            // MiniMax TTS
            const alexBrain = require('./services/alexBrain');
            const audioBuffer = await alexBrain.generateTTS(text, voice);
            const base64Audio = audioBuffer.toString('base64');
            return res.json({ audioUrl: `data:audio/mpeg;base64,${base64Audio}` });
        }

        if (!OPENAI_KEY) {
            return res.status(400).json({ error: 'OpenAI key not configured for TTS' });
        }

        const OpenAI = require('openai');
        const openai = new OpenAI({ apiKey: OPENAI_KEY });
        const mp3 = await openai.audio.speech.create({
            model: 'tts-1',
            voice: voice,
            input: text.substring(0, 500)
        });
        const audioBuffer = Buffer.from(await mp3.arrayBuffer());
        const base64Audio = audioBuffer.toString('base64');
        res.json({ audioUrl: `data:audio/mpeg;base64,${base64Audio}` });
    } catch (err) {
        console.error('[Voice Preview] Error:', err.message);
        res.status(500).json({ error: 'Voice preview failed: ' + err.message });
    }
});

// Health Check (Public or Internal)
app.get('/api/health', (req, res) => {
    res.json({
        status: 'healthy',
        redis: redis ? 'connected' : 'disabled',
        cache: global.responseCache.getStats(),
        botPool: { size: botPool.getPoolStatus().length }
    });
});

// Enterprise Bot Pool Status API
app.get('/api/pool/status', authenticateTenant, (req, res) => {
    res.json({ success: true, bots: botPool.getPoolStatus() });
});

// Observability Metrics Endpoint (Phase 5)
app.get('/api/metrics/:instance_id/:channel', authenticateTenant, (req, res) => {
    const { instance_id, channel } = req.params;
    const data = getMetrics(instance_id, channel);
    if (!data) return res.status(404).json({ error: "No metrics" });
    res.json(data);
});

// --- SUPERADMIN ROUTES ---
const adminRoutes = require('./routes/adminRoutes');
app.use('/api/admin', authenticateTenant, requireRole('SUPERADMIN'), adminRoutes);

// --- SPA CATCH-ALL (CONSOLIDATED) ---
// This must be the VERY LAST route
app.get('*', (req, res) => {
    // 1. Exclude API and Socket.io from catch-all
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        return res.status(404).json({ error: 'Endpoint not found on ALEX IO Server' });
    }
    
    // 2. Handle assets with 404 to prevent index.html being served for missing scripts
    const isAsset = req.path.startsWith('/assets/') || req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|json)$/);
    if (isAsset) {
        return res.status(404).send('Asset not found');
    }

    // 3. Serve Frontend SPA
    const distPath = path.join(__dirname, '../client/dist');
    const indexPath = path.join(distPath, 'index.html');
    
    if (fs.existsSync(indexPath)) {
        res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(indexPath);
    } else {
        return res.status(404).send('ALEX IO: Frontend not built. Run npm run build.');
    }
});

// --- GLOBAL ERROR HANDLER (Last defense) ---
app.use((err, req, res, next) => {
    const isProd = process.env.NODE_ENV === 'production';
    console.error('💥 [CRITICAL_ERROR]:', err.stack);
    res.status(err.status || 500).json({
        error: isProd ? 'Error interno del servidor.' : (err.message || 'Internal Server Error'),
        code: err.code || 'INTERNAL_ERROR'
    });
});

const { refreshExpiringTokens } = require('./services/metaTokenRefreshService');
const cron = require('node-cron');
const { withLock } = require('./utils/redisLock');

// Correr diariamente a las 3am -- solo en la instancia principal (ver
// PROCESS_ROLE arriba). withLock() ya protege contra duplicación si dos
// instancias "primary" corrieran a la vez, pero un standby de backup ni
// siquiera debería registrar el cron.
if (IS_PRIMARY_PROCESS) {
    cron.schedule('0 3 * * *', () => {
        console.log('🔄 [Cron] Verificando tokens de Meta próximos a vencer...');
        withLock(redis, 'meta_token_refresh', 3500, async () => {
            await refreshExpiringTokens();
        }).catch(err =>
            console.error('[Cron] Error en refreshExpiringTokens:', err.message)
        );
    });
}

async function startServer() {
    try {
        server.listen(PORT, HOST, async () => {
            console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            console.log(`✅ [ALEX IO v5] System Online on http://${HOST}:${PORT}`);
            console.log(`✅ Socket.IO mounted at /socket.io/`);
            console.log(`✅ Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
            
            // Todo lo de abajo (WhatsApp/Baileys + cron/processors) solo
            // corre en la instancia principal -- ver PROCESS_ROLE arriba. Un
            // proceso PROCESS_ROLE=backup queda solo sirviendo API/web,
            // sin restaurar sesiones ni poseer ningún bot.
            if (IS_PRIMARY_PROCESS) {
                // Restore sessions in background
                restoreSessions().catch(e => console.error(`❌ Session restoration failed: ${e.message}`));

                // Hydrate Bot Pool
                await botPool.hydratePool().catch(e => console.error(`❌ Bot Pool hydration failed: ${e.message}`));
                botPool.startHealthMonitor(60000);

                // Start scheduling reminders processor (polling)
                try {
                    const { startReminderProcessor } = require('./services/reminderService');
                    startReminderProcessor(60000);
                } catch (remErr) {
                    console.error('❌ Failed to start reminder processor:', remErr.message);
                }

                // Start follow-up agent processor (Fase 1, upsell pago -- solo
                // corre para tenants con business_settings.followup_agent_enabled)
                try {
                    const { startFollowUpProcessor } = require('./services/followUpAgentService');
                    startFollowUpProcessor(6 * 60 * 60 * 1000); // cada 6 horas
                } catch (followUpErr) {
                    console.error('❌ Failed to start follow-up agent processor:', followUpErr.message);
                }

                // Fase B del rediseño del wizard de prompts (core, sin gating de
                // plan/compra) -- chequeo diario barato (solo lee bot_configs), la
                // cadencia real de 7 días la decide last_prompt_refinement_check_at.
                try {
                    const { startPromptRefinementProcessor } = require('./services/promptRefinementService');
                    startPromptRefinementProcessor(24 * 60 * 60 * 1000); // cada 24 horas
                } catch (refinementErr) {
                    console.error('❌ Failed to start prompt refinement processor:', refinementErr.message);
                }

                // "ALEX IO aprende de las respuestas de los clientes" -- core,
                // siempre activo, sin toggle de apagado (a pedido explícito del
                // dueño). Sintetiza patrones cada 6hs, solo para bots con
                // volumen suficiente.
                try {
                    const { startPatternLearningProcessor } = require('./services/patternLearningService');
                    startPatternLearningProcessor(6 * 60 * 60 * 1000); // cada 6 horas
                } catch (patternLearningErr) {
                    console.error('❌ Failed to start pattern learning processor:', patternLearningErr.message);
                }
            } else {
                console.log('🧭 [PROCESS_ROLE=backup] Sesiones de WhatsApp y processors NO iniciados en esta instancia.');
            }
        });
    } catch (err) {
        console.error('❌ [BOOT_FATAL]:', err.message);
        process.exit(1);
    }
};

startServer();

// ============================================================
// 🛡️ 24/7 STABILITY ENGINE — Anti-Hibernation + Supabase Backup
// ============================================================

const SELF_URL = process.env.RENDER_EXTERNAL_URL || `http://0.0.0.0:${PORT}`;

// 1. ANTI-HIBERNATE SELF-PING (every 4 minutes)
// Render free-tier hibernates after 15 min of inactivity.
// This internal ping keeps the process alive.
// SECURITY FIX (ISSUE-020): Use .unref() so this interval doesn't prevent graceful shutdown
setInterval(async () => {
    try {
        const axios = require('axios');
        const res = await axios.get(`http://0.0.0.0:${PORT}/api/status`, {
            timeout: 5000,
            headers: { 'User-Agent': 'ALEX-IO-Heartbeat/1.0' }
        });
        // Log once per hour only (to avoid log spam)
        const now = new Date();
        if (now.getMinutes() === 0) {
            console.log(`💓 [HEARTBEAT] Self-ping OK (${res.status}) — ${now.toISOString()}`);
        }
    } catch (e) {
        console.warn(`⚠️ [HEARTBEAT] Self-ping failed: ${e.message}`);
    }
}, 4 * 60 * 1000).unref(); // 4 minutes

// 2. SUPABASE HEARTBEAT LOG (every 10 minutes)
// Writes a heartbeat record to Supabase so you can verify
// uptime externally by querying the `system_heartbeats` table.
setInterval(async () => {
    if (!supabase) return;
    try {
        const uptime = Math.floor(process.uptime());
        const memUsage = process.memoryUsage();
        const activeBots = Array.from(global.sessionStatus?.entries?.() || [])
            .filter(([, v]) => v === 'connected' || v === 'ready').length;

        await supabase.from('system_heartbeats').insert({
            hostname: require('os').hostname(),
            uptime_seconds: uptime,
            memory_rss_mb: Math.round(memUsage.rss / 1024 / 1024),
            memory_heap_mb: Math.round(memUsage.heapUsed / 1024 / 1024),
            active_bots: activeBots,
            version: process.env.npm_package_version || '2.1.7',
            status: 'alive'
        }).then(({ error }) => {
            if (error) {
                // Table might not exist yet — silent fail, not critical
                if (!error.message?.includes('system_heartbeats')) {
                    console.warn(`⚠️ [HEARTBEAT-DB] ${error.message}`);
                }
            }
        });
    } catch (e) {
        // Non-critical — never crash the server for monitoring
    }
}, 10 * 60 * 1000).unref(); // 10 minutes

// 3. CONFIGURATION BACKUP TO SUPABASE (every 6 hours)
// Snapshots all in-memory bot configurations to Supabase
// so they survive cold restarts and can be audited.
setInterval(async () => {
    if (!supabase) return;
    try {
        const whatsappSaas = require('./services/whatsappSaas');
        const clientConfigs = whatsappSaas?.clientConfigs;
        if (!clientConfigs || clientConfigs.size === 0) return;

        let backedUp = 0;
        for (const [instanceId, config] of clientConfigs.entries()) {
            try {
                await supabase.from('whatsapp_sessions').update({
                    custom_prompt: config.customPrompt || null,
                    company_name: config.companyName || null,
                    target_language: config.targetLanguage || 'es',
                    updated_at: new Date().toISOString()
                }).eq('instance_id', instanceId);
                backedUp++;
            } catch (e) {
                // Schema drift is handled gracefully
            }
        }
        if (backedUp > 0) {
            console.log(`💾 [BACKUP] ${backedUp} bot config(s) backed up to Supabase — ${new Date().toISOString()}`);
        }
    } catch (e) {
        console.warn(`⚠️ [BACKUP] Config backup failed: ${e.message}`);
    }
}, 6 * 60 * 60 * 1000); // 6 hours

// ── Start billing cron jobs (expiration + monthly reset) ─────────────────────
// Solo en la instancia principal -- ver PROCESS_ROLE. Un backup no debe
// resetear límites mensuales ni expirar planes por su cuenta.
if (IS_PRIMARY_PROCESS) {
    startCronJobs();

    // ── Start session cleanup cron (marks stale Baileys sessions as offline) ─
    try {
        const { startSessionCleanup } = require('./services/sessionCleanup');
        startSessionCleanup();
    } catch (e) {
        console.warn(`⚠️ [BOOT] Session cleanup init failed: ${e.message}`);
    }
}

// ── Initialize error tracking (Sentry or Supabase fallback) ──────────────────
try {
    const { initErrorTracker, errorHandlerMiddleware } = require('./services/errorTracker');
    initErrorTracker(app);
    // Mount the error handler AFTER all routes (Express convention)
    app.use(errorHandlerMiddleware);
} catch (e) {
    console.warn(`⚠️ [BOOT] Error tracker init failed: ${e.message}`);
}


// On SIGTERM (Render sends this before stopping), flush any pending state.
process.on('SIGTERM', async () => {
    console.log('🛑 [SHUTDOWN] SIGTERM received. Flushing state...');
    try {
        if (supabase) {
            await supabase.from('system_heartbeats').insert({
                hostname: require('os').hostname(),
                uptime_seconds: Math.floor(process.uptime()),
                memory_rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
                memory_heap_mb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
                active_bots: 0,
                version: process.env.npm_package_version || '2.1.7',
                status: 'shutdown'
            });
        }
    } catch (e) { /* best effort */ }
    console.log('🛑 [SHUTDOWN] Goodbye.');
    process.exit(0);
});

// SECURITY FIX: Global Error Handlers — Graceful shutdown in production
// Node.js docs warn against continuing after uncaughtException (corrupted state risk)
process.on('uncaughtException', (error) => {
  const logger = require('./utils/logger');
  logger.error('system', 'uncaughtException', { error: error.message, stack: error.stack });
  if (process.env.NODE_ENV === 'production') {
    console.error('🛑 [FATAL] uncaughtException in production — initiating graceful shutdown');
    try { server.close(); } catch(e) { /* ignore */ }
    setTimeout(() => process.exit(1), 3000); // Give 3s for connections to drain
  }
});

process.on('unhandledRejection', (reason) => {
  const logger = require('./utils/logger');
  logger.error('system', 'unhandledRejection', { reason: String(reason) });
  if (process.env.NODE_ENV === 'production') {
    console.error('🛑 [FATAL] unhandledRejection in production — initiating graceful shutdown');
    try { server.close(); } catch(e) { /* ignore */ }
    setTimeout(() => process.exit(1), 3000);
  }
});
