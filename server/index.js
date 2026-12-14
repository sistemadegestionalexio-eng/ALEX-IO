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
const { rolEfectivo } = require('./utils/roleSafeguard');
// ALEX IO HEARTBEAT - 2026-04-30 02:00
const BOOT_TIME = new Date().toISOString();
const cors = require('cors');
const pino = require('pino');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./middleware/auth');
const { verifyLocalJwtForSocket } = require('./services/socketAuth');

const { isConfiguredAdminEmail, getConfiguredAdminEmails } = require('./utils/adminConfig');
const { verifySenderId } = require('./utils/webchatSenderToken');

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
            // SECURITY FIX: `origin.endsWith('alexio.online')` matched ANY
            // string ending in that literal substring, including attacker
            // domains like "https://evilalexio.online". Parse the real
            // hostname instead (same fix as middleware/corsConfig.js).
            let isAlexioHost = false;
            try {
                const hostname = new URL(origin).hostname.toLowerCase();
                isAlexioHost = hostname === 'alexio.online' || hostname.endsWith('.alexio.online');
            } catch { /* malformed origin, treat as not matching */ }
            if (allowedList.includes(origin) || isAlexioHost || (process.env.NODE_ENV !== 'production' && origin && origin.includes('localhost'))) return callback(null, true);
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

// Voz en tiempo real (Telnyx Conversation Relay, Fase 0) -- WebSocket
// crudo (paquete `ws`) sobre el mismo servidor HTTP que Socket.IO, en un
// path distinto (/socket.io vs /api/telnyx/voice-relay/stream) -- ambos
// coexisten sin pisarse porque cada uno filtra el upgrade por su propio
// path. Se attachea acá, antes de server.listen(), para que el listener
// de 'upgrade' quede registrado desde el arranque.
const { attachConversationRelayServer, CONVERSATION_RELAY_WS_PATH } = require('./services/telnyxConversationRelayService');
const { attachDialerRelayServer, DIALER_RELAY_WS_PATH } = require('./services/dialerConversationRelayService');
const voiceRelayWss = attachConversationRelayServer(server);
const dialerRelayWss = attachDialerRelayServer(server);

// Dispatcher único de 'upgrade' para los 2 WebSocketServer custom de
// arriba (ambos con noServer:true a propósito) -- enruta por pathname a
// la instancia correcta. Necesario porque 2 ws.Server con {server, path}
// en el mismo httpServer se pisan entre sí (el registrado primero aborta
// con 400 cualquier request que no sea su propio path, antes de que el
// segundo llegue a correr -- bug real encontrado al sumar el dialer, ver
// el comentario largo en telnyxConversationRelayService.js). Socket.IO
// (mounted más abajo) maneja su propio path (/socket.io/) por su cuenta,
// sin conflicto con esto.
server.on('upgrade', (req, socket, head) => {
    let pathname;
    try {
        pathname = new URL(req.url, 'http://localhost').pathname;
    } catch (e) {
        return; // URL inválida -- dejar que otros listeners (o ninguno) lo manejen
    }
    if (pathname === CONVERSATION_RELAY_WS_PATH) {
        voiceRelayWss.handleUpgrade(req, socket, head, (ws) => voiceRelayWss.emit('connection', ws, req));
    } else if (pathname === DIALER_RELAY_WS_PATH) {
        dialerRelayWss.handleUpgrade(req, socket, head, (ws) => dialerRelayWss.emit('connection', ws, req));
    }
    // Sin match -- no responder ni destruir el socket, dejar que otro
    // listener de 'upgrade' (Socket.IO) decida.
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
const { getMetrics } = require('./services/observability');
const { requestLogger } = require('./middleware/requestLogger');
const botPool = (() => { try { return require('./services/botPoolRouter'); } catch(e) { return { getPoolStatus: () => [], hydratePool: async () => {}, startHealthMonitor: () => {} }; } })();

// --- BILLING ---
const billingWebhookRouter = require('./routes/webhooks-billing');
const billingPortalRouter  = require('./routes/billing-portal');
const { cronRouter } = require('./services/cron-billing');

// --- PARTNERS & AGENCY ---
const partnersRouter = require('./routes/partners');
const agencyRouter = require('./routes/agencyRoutes');

// Redis Client (centralized service)
const { redis, isRedisEnabled, incrementRateLimitCounter } = require('./services/redisService');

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
        // SECURITY FIX (auditoría 43277ea, bug #1): verifyLocalJwtForSocket
        // rechaza un JWT de alumno (role:'STUDENT') -- mismo criterio que
        // authenticateTenant en middleware/auth.js. Sin esto, cualquier
        // email registrado como alumno de un tenant con el addon de tutor/
        // coach podía unirse a la sala `tenant:${tenantId}` del negocio real
        // (wa_qr/wa_log/livechat:outbound).
        try {
            socket.tenant = verifyLocalJwtForSocket(token, getJwtSecret());
            return next();
        } catch (e) {
            if (e.code === 'STUDENT_TOKEN_NOT_ALLOWED') {
                return next(new Error('Authentication error: student token not allowed'));
            }
            // Not a local JWT or invalid secret, try Supabase
        }

        // 2. Try Supabase Token
        if (isSupabaseEnabled) {
            const { data: { user }, error } = await supabase.auth.getUser(token);
            if (!error && user) {
                const isAdmin = isConfiguredAdminEmail(user.email);
                socket.tenant = {
                    id: isAdmin ? 'tenant_superadmin' : user.id,
                    // El rol de user_metadata lo puede escribir el usuario: solo
                    // la lista de emails del servidor concede SUPERADMIN.
                    role: rolEfectivo(user.user_metadata?.role, isAdmin),
                    // Una cuenta nueva no arranca en PRO: el plan lo define la base.
                    plan: user.user_metadata?.plan || (isAdmin ? 'ENTERPRISE' : 'FREE')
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
    // LC1 (12 dic 2026): sin esto, cualquier socket (ni siquiera hace
    // falta estar autenticado -- este evento es público) podía mandar el
    // senderId de OTRO visitante real y escuchar en vivo las respuestas
    // del bot que le llegan a ese visitante. `signature` viene del mismo
    // GET /webchat/session que usa el REST handler (utils/webchatSenderToken.js).
    socket.on('webchat:join', ({ senderId, tenantId, signature }) => {
        // SECURITY FIX: Ensure webchat rooms are tenant-isolated
        const effectiveTenant = socket.tenant?.id || tenantId;
        if (senderId && effectiveTenant && verifySenderId(effectiveTenant, senderId, signature)) {
            const roomName = `webchat:${effectiveTenant}:${senderId}`;
            socket.join(roomName);
            console.log(`💬 [WebChat] ${senderId} joined room ${roomName}`);
        } else if (senderId) {
            console.warn(`⚠️ [WebChat] join rechazado -- firma inválida para senderId ${senderId}`);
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
// --- DYNAMIC CORS SYSTEM (Hardened) — extracted to middleware/corsConfig.js
// (refactor: task #35, no behavior change). supabase/isSupabaseEnabled stay
// required here too — used by many other handlers throughout this file.
const { supabase, isSupabaseEnabled } = require('./services/supabaseClient');

// 4 agosto 2026: rastro real de cada arranque -- ver
// sql/33_PROCESS_ROLE_BOOT_AUDIT.sql. Se dispara para CUALQUIER
// process_role (primary o backup) para poder ver el cuadro completo de
// todos los workers. Fire-and-forget, no bloquea el boot.
if (isSupabaseEnabled) {
    supabase.from('server_boot_log').insert({
        hostname: require('os').hostname(),
        worker_id: process.env.WORKER_ID || 'unset',
        process_role: PROCESS_ROLE,
        is_primary: IS_PRIMARY_PROCESS,
        app_version: process.env.npm_package_version || '5.0.0',
        node_env: process.env.NODE_ENV || 'production'
    }).then(({ error }) => {
        if (error) console.warn('⚠️ [BootAudit] No se pudo registrar el arranque:', error.message);
    }).catch(() => {});
}

const { corsOptions, invalidateDomainsCache } = require('./middleware/corsConfig');

// 22 agosto 2026: el widget embebible (/api/widget/message, cargado por
// GET /widget.js) está pensado para correr desde CUALQUIER sitio de un
// tercero -- el propio negocio del tenant, un dominio que la plataforma
// nunca conoce de antemano -- pero el cors(corsOptions) global de abajo
// solo permite dominios propios de ALEX IO o de White Label ya
// registrados (corsConfig.js). Confirmado real probando el widget desde
// un hosting de cliente simulado: el fetch() del widget se rechazaba con
// un error de CORS porque el dominio del cliente nunca puede estar en esa
// whitelist por diseño. Se excluye este único endpoint público del
// chequeo estricto -- no lleva cookies/credenciales (auth es por
// tenantId en el body, no por sesión), así que abrir el origen acá no
// expone nada que el resto de la API no siga protegiendo. La restricción
// OPCIONAL por dominio que un tenant puede configurar (`webchat_allowed_
// origins`, sección 83) sigue aplicando dentro del propio handler.
// /widget.js entra acá también -- aunque un <script src> normal no manda
// header Origin (y por eso el cors() global lo dejaría pasar igual, vía su
// propio `if (!origin) return callback(null, true)`), no hay garantía de
// que TODOS los navegadores/casos se comporten así -- si alguno manda
// Origin, el middleware estricto lo rechazaría antes de llegar siquiera a
// la ruta real (webchatRoutes.js), donde vive el fix del header CORP.
const PUBLIC_WIDGET_PATHS = new Set(['/api/widget/message', '/widget.js']);
app.use((req, res, next) => {
    if (!PUBLIC_WIDGET_PATHS.has(req.path)) return cors(corsOptions)(req, res, next);

    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        return res.sendStatus(204);
    }
    next();
});

// Endpoint para refrescar cache de CORS manualmente
app.post('/api/superadmin/refresh-cors-cache', authenticateTenant, requireRole('SUPERADMIN'), async (req, res) => {
    const domains = await invalidateDomainsCache();
    res.json({ success: true, domains });
});

// 5 sep 2026 (auditoría externa, hallazgo real confirmado): este router
// se montaba ANTES de app.use(helmet(...)) -- en Express el orden de
// middleware importa, así que cualquier request resuelto acá (ej.
// GET /api/saas/white-label-config) nunca pasaba por Helmet y su
// respuesta salía sin CSP/X-Frame-Options/HSTS/etc. Se movió el mount
// a después de Helmet -- mismo comportamiento funcional, ahora con los
// headers de seguridad aplicados también acá.
const whiteLabelPublicRouter = require('./routes/whiteLabelPublic');

// --- SECURITY HEADERS (Hardened) ---
const isProd = process.env.NODE_ENV === 'production';
// 21 octubre 2026 (auditoría externa, Codex) -- varios endpoints de este
// archivo devolvían `error.message` crudo al cliente (nombres de
// columna/constraint de Postgres, detalle de proveedores externos).
// Mismo patrón ya aplicado en 8 archivos de rutas (sección 115 de
// CLAUDE.md) -- acá faltaba aplicarlo en index.js.
const safeError = (err, fallback = 'No fue posible completar la operación.') => (isProd ? fallback : (err?.message || fallback));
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
                "https://*.fbcdn.net",
                // 16 agosto 2026: el widget de chat de la landing
                // (WebChatWidget.jsx, bot_ventas_landing) exige un captcha
                // de Cloudflare Turnstile antes de dejar escribir -- pero
                // esta CSP nunca incluyó el dominio que sirve el script
                // real (challenges.cloudflare.com), así que el navegador
                // lo bloqueaba en silencio (confirmado en vivo en la
                // consola de alexio.online). El widget quedaba "pidiendo"
                // el captcha sin que nunca llegara a dibujarse -- mismo
                // patrón exacto ya encontrado y corregido para el SDK de
                // Facebook en la sección 63 de CLAUDE.md, nunca aplicado acá.
                "https://challenges.cloudflare.com"
            ],
            frameSrc: [
                "'self'",
                "https://www.facebook.com",
                "https://web.facebook.com",
                "https://staticxx.facebook.com",
                "https://challenges.cloudflare.com",
                // 21 agosto 2026: video de bienvenida embebido de YouTube
                // (WelcomeVideoModal.jsx) -- sin esto el iframe se bloquea
                // igual aunque el código del componente ya arme la URL de
                // embed correcta.
                "https://www.youtube.com"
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
                "https://challenges.cloudflare.com",
                !isProd ? "ws://localhost:*" : ""
            ].filter(Boolean),
            // 16 agosto 2026: encontrado de paso en la misma investigación
            // -- client/src/index.css importa la fuente Inter desde Google
            // Fonts, pero sin styleSrc/fontSrc explícitos esta CSP caía al
            // default de Helmet ("style-src 'self' 'unsafe-inline'", sin
            // fonts.googleapis.com), bloqueando la hoja de estilos de la
            // fuente en TODA la app, no solo la landing -- confirmado en
            // la consola real. Sin relación con el bug del captcha, mismo
            // tipo de gap (dominio externo no whitelisteado).
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com"
            ],
            fontSrc: [
                "'self'",
                "https://fonts.gstatic.com"
            ]
        }
    }
}));

app.use('/', whiteLabelPublicRouter);

// Unified JSON parser with rawBody capture for HMAC verification (Meta, TikTok, Binance)
app.use('/api/webhooks/mercadopago', express.json(), require('./routes/mercadopagoWebhook'));

// 13 dic 2026: contador por endpoint, para saber quién genera el volumen sin
// depender de pg_stat_statements (que se resetea con cada reinicio de la base).
const contadoresPorRuta = new Map();
app.use((req, _res, next) => {
    try {
        const clave = `${req.method} ${req.path}`;
        contadoresPorRuta.set(clave, (contadoresPorRuta.get(clave) || 0) + 1);
    } catch (_) { /* nunca romper una request por el contador */ }
    next();
});

app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

// 17 agosto 2026: sin `verify`, req.rawBody nunca se capturaba para
// requests application/x-www-form-urlencoded -- mismo bug de firma ya
// encontrado y corregido 5 veces esta sesión para webhooks JSON
// (Discord/TikTok/LINE/Kakao/Telnyx), pero nunca aplicado a este
// parser. Los webhooks de TeXML de Telnyx (llamadas de voz entrantes)
// mandan form-urlencoded, no JSON -- sin este fix, cualquier
// verificación de firma ed25519 sobre ese tipo de webhook fallaría
// siempre, porque JSON.stringify(req.body) no reproduce los bytes que
// Telnyx realmente firmó.
app.use(express.urlencoded({
  extended: true,
  limit: '10mb',
  verify: (req, res, buf) => {
    if (!req.rawBody) req.rawBody = buf;
  }
}));

app.use('/api/billing', require('./routes/billingRoutes'));

// --- META CLOUD API & INSTAGRAM ---
// 30 jul 2026: se desmontó y borró metaWebhookRoutes.js (código muerto y
// roto -- llamaba a alexBrain.processMessage(), que no existe; el
// webhook real de Meta apunta a /api/webhooks/messenger y
// /api/webhooks/instagram, ver routes/webhooks-multi.js).
app.use('/api/meta/auth', require('./routes/metaAuthRoutes'));

// --- HEALTH & OBSERVABILITY ---
app.use('/health', require('./routes/healthRoutes'));
app.get('/', (req, res) => res.status(200).send('ALEX IO Backend API is running'));

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// ── WebBot Connector endpoints — extracted to routes/webchatRoutes.js
// (refactor: task #35, no behavior change; same paths as before) ─────────────
app.use(require('./routes/webchatRoutes'));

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
    // El rol de user_metadata NO puede conceder SUPERADMIN (lo escribe el
    // propio usuario desde Supabase Auth). Solo la lista de emails del servidor.
    const isAdmin = ADMIN_EMAILS.includes(email?.toLowerCase().trim());
    const userRole = rolEfectivo(user.user_metadata?.role, isAdmin);
    console.log(`[Auth:buildToken] email=${email}, userRole=${userRole}, isAdmin=${isAdmin}, ADMIN_EMAILS=[${ADMIN_EMAILS.join(',')}]`);
    // Multi-usuario por tenant: si `user.id` es un miembro de equipo
    // invitado (fila activa en team_members), el tenant real que este
    // token debe representar es el del dueño que lo invitó -- ver
    // server/utils/teamResolver.js. El admin configurado nunca pasa por
    // esto (siempre 'tenant_superadmin').
    const { resolveEffectiveTenantId } = require('./utils/teamResolver');
    const { tenantId, isTeamMember } = isAdmin
        ? { tenantId: 'tenant_superadmin', isTeamMember: false }
        : await resolveEffectiveTenantId(supabase, user.id);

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
            // Check if user is managed by a white label partner -- por
            // tenantId (ya resuelto arriba), no por user.id: un miembro de
            // equipo invitado debe ver el mismo branding que el dueño del
            // tenant que está operando.
            const { data: dbUser } = await supabase
                .from('users')
                .select('managed_by_partner_id')
                .eq('id', tenantId)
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
    const realPlan = await resolveTenantPlan(supabase, tenantId, isAdmin);

    return {
        token: jwt.sign({
            tenantId,
            email,
            plan: realPlan,
            role: finalRole,
            isWhiteLabelUser,
            managedByPartner,
            isTeamMember,
            // 21 octubre 2026: se embebe el auth.users.id REAL de quien se
            // loguea (distinto de `tenantId` cuando es un miembro de equipo
            // invitado -- `tenantId` ya apunta al dueño real) para que
            // middleware/auth.js pueda re-chequear en vivo contra
            // `team_members` si sigue activo, en vez de confiar ciegamente
            // en el booleano `isTeamMember` durante las 24hs de vida del
            // token (ver sección 104/146 de CLAUDE.md -- mismo tipo de
            // staleness ya resuelto para `plan` en la sección 48).
            userId: user.id
        }, getJwtSecret(), { expiresIn: '24h' }), // reduced from 7d — compromised tokens expire sooner
        refreshToken: jwt.sign({
            tenantId,
            email,
            type: 'refresh'
        }, getJwtSecret(), { expiresIn: '30d' }),
        tenantId,
        role: finalRole,
        isWhiteLabelUser,
        managedByPartner,
        isTeamMember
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

    // 13 sep 2026 (auditoría externa Codex, P1 confirmado): antes, Turnstile
    // solo se validaba SI `cf_token` ya venía en el body -- un cliente podía
    // omitirlo y saltear el captcha entero, incluso con TURNSTILE_SECRET
    // configurado en producción. Y si la llamada a Cloudflare fallaba
    // (red/timeout/5xx), el catch solo logueaba y dejaba pasar (fail-open
    // real). Este endpoint sigue exigiendo un access_token de Supabase
    // válido preexistente -- saltear Turnstile no es un bypass de
    // autenticación, pero sí anula la defensa anti-bot/anti-abuso.
    const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET;
    const turnstileEnabled = !!TURNSTILE_SECRET && process.env.NODE_ENV === 'production';
    if (turnstileEnabled) {
        if (!cf_token) {
            return res.status(400).json({ error: 'Verificación de seguridad requerida.', code: 'CAPTCHA_REQUIRED' });
        }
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
            // Fail-closed: si no se puede verificar el captcha, no se deja
            // pasar la request -- antes esto era fail-open (solo logueaba).
            console.error('[Turnstile] Verification error (fail-closed):', err.message);
            return res.status(503).json({ error: 'No se pudo verificar el captcha, intentá de nuevo en un momento.' });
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
        whiteLabelBrand: req.auth.whiteLabelBrand,
        isTeamMember: req.auth.isTeamMember,
        closerMode: req.auth.closerMode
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

// 30 sep 2026: login de alumno para los tenants "solo web" (tutor de
// idiomas / coach de entrevistas) -- rol STUDENT, JWT separado del de
// negocio (ver middleware/studentAuth.js). /auth público (sin JWT, el
// alumno todavía no tiene sesión); /chat detrás de authenticateStudent
// (dentro de studentChat.js mismo).
const studentAuthRouter = require('./routes/studentAuth');
const studentChatRouter = require('./routes/studentChat');
app.use('/api/student/auth', studentAuthRouter);
app.use('/api/student/chat', studentChatRouter);

// 1 oct 2026: coach de entrevistas laborales -- mismo armazón del tutor
// de idiomas (mismas tablas students/pending_student_otp, mismo JWT de
// alumno), gate propio por interview_coach_purchased. Ver
// routes/interviewCoachAuth.js / interviewCoachChat.js.
const interviewCoachAuthRouter = require('./routes/interviewCoachAuth');
const interviewCoachChatRouter = require('./routes/interviewCoachChat');
app.use('/api/interview-coach/auth', interviewCoachAuthRouter);
app.use('/api/interview-coach/chat', interviewCoachChatRouter);

// 4 oct 2026: API motor para Puentes Globales -- server-to-server puro
// (nunca un navegador), auth por API key hasheada (ver
// middleware/engineApiKeyAuth.js, montada dentro de engineApi.js mismo).
// Etapa 1: coach con 1 track, /sessions + /turns + /end, store:false.
app.use('/api/engine', require('./routes/engineApi'));

// Multi-usuario por tenant (ver CLAUDE.md): GET /:token + POST /accept --
// público, sin JWT (el invitado todavía no tiene cuenta). Gestión
// autenticada (invitar/listar/revocar) en /api/saas/team, montada más
// abajo junto al resto de rutas de /api/saas.
app.use('/api/team-invite', require('./routes/teamInvite'));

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

        let { data, error: pendingErr } = await supabaseAdmin
            .from('pending_signups')
            .select('full_name, address, whatsapp_number, business_description, closer_trial, verified_at')
            .eq('id', verifiedSignup.signupId)
            .maybeSingle();

        // Fail-safe si 55_CLOSER_TRIAL_CAMPAIGN.sql todavía no corrió --
        // no bloquear el registro (el camino real de más volumen) por una
        // columna que solo importa para el embudo de campaña de prueba.
        // PostgREST no siempre devuelve el código Postgres real (42703), y
        // el texto del mensaje difiere entre un INSERT/UPSERT ("Could not
        // find the 'X' column of 'Y' in the schema cache", mismo patrón ya
        // usado en leadsAndBroadcast.js PUT /bots/:id) y un SELECT directo
        // ("column Y.X does not exist") -- se cubren ambos formatos.
        const missingClosertrialCol =
            pendingErr?.message?.match(/Could not find the '([^']+)' column/i)?.[1] ||
            pendingErr?.message?.match(/column [\w.]+\.([\w]+) does not exist/i)?.[1];
        if (pendingErr && missingClosertrialCol === 'closer_trial') {
            console.warn('[Register] closer_trial no existe todavía en pending_signups -- reintentando sin ese campo');
            ({ data, error: pendingErr } = await supabaseAdmin
                .from('pending_signups')
                .select('full_name, address, whatsapp_number, business_description, verified_at')
                .eq('id', verifiedSignup.signupId)
                .maybeSingle());
        }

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
            business_description: data.business_description,
            closer_trial: data.closer_trial === true
        };
    } else {
        // Ya validados/requeridos por registerSchema (superRefine) cuando
        // no viene signupVerificationToken -- se toman directo del body,
        // sin verificación por OTP.
        signupData = {
            full_name: req.body.fullName.trim(),
            address: req.body.address.trim(),
            whatsapp_number: normalizeWhatsapp(req.body.whatsappNumber),
            business_description: req.body.businessDescription.trim(),
            // El registro de campaña de prueba (Plan Closer) exige
            // verificación real por WhatsApp -- sin ese flujo activo,
            // nunca se puede pedir la activación automática de Modo Closer.
            closer_trial: false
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

        // 11 sep 2026 (rediseño Plan Closer): si el registro vino de un
        // link de campaña de prueba gratis, ya verificado por WhatsApp
        // (closer_trial=true en pending_signups), se activa Modo Closer
        // automático -- sin pasar por SuperAdmin ni ninguna cola de
        // aprobación, decisión ya confirmada con el dueño. Fire-and-forget,
        // no bloquea la respuesta del registro si falla.
        if (signupData.closer_trial) {
            supabaseAdmin
                .from('business_settings')
                .upsert(
                    { tenant_id: data.user.id, closer_mode_enabled: true, closer_free_campaign_used: false },
                    { onConflict: 'tenant_id' }
                )
                .then(({ error: closerErr }) => {
                    if (closerErr) console.error('[Register] No se pudo activar Modo Closer automático:', closerErr.message);
                });
        }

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
        res.status(500).json({ error: safeError(err, 'No se pudo registrar el usuario.') });
    }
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

// --- API ROUTES ---
// NOTE (task #35 refactor, Fase 0): this used to be the FIRST of two
// `GET /api/status` handlers registered in this file. Express matches
// route registration order and neither called next(), so this static/fake
// payload always won and the real diagnostics handler further below
// (redis/uptime/memory) was dead code, unreachable. Removed this one and
// kept the real one — the only frontend caller (SaasDashboard.jsx:246)
// only checks res.ok, never reads the body, so this is safe.

// AI Diagnostics + Socket Test — REMOVED (security audit: exposed internal config)




// ============================================
// SUPER ADMIN API
// ============================================
const superadminRouter = require('./routes/superadmin');
app.use('/api/superadmin', authenticateTenant, superadminRouter);

// Misc legacy/SRE routes (/save-bot, /system-status, /api/sre/health,
// /api/sre/logs) — extracted to routes/miscLegacyRoutes.js (refactor: task
// #35, no behavior change; same paths as before).
app.use(require('./routes/miscLegacyRoutes'));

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

// 1 nov 2026: mismo patrón, extendido al guion del dialer de voz
// (ventas/cobranza) -- ver services/dialerPromptRefinementService.js.
const dialerRefinementApprovalRouter = require('./routes/dialerRefinementApproval');
app.use('/api/dialer-refinement-approval', dialerRefinementApprovalRouter);

// 30 oct 2026, Fase 4 del plan de integración de Harvey: links de
// aprobar/rechazar el primer email de prospección propia del dueño
// (público, sin JWT -- seguridad vía token HMAC, mismo mecanismo que
// followup-approval/prompt-refinement-approval).
const prospectingApprovalRouter = require('./routes/prospectingApproval');
app.use('/api/prospecting-approval', prospectingApprovalRouter);

// Panel de Fase B dentro de ConfigTab.jsx (autenticado, JWT) -- per-bot,
// sin hasAddon (es una feature del core, no un addon pago).
const promptRefinementDashboardRouter = require('./routes/promptRefinementDashboard');
app.use('/api/saas/prompt-refinement', authenticateTenant, promptRefinementDashboardRouter);

// Video de bienvenida post-login (autenticado, JWT) -- GET /status,
// POST /video-seen. Ver client/src/components/WelcomeVideoModal.jsx.
const onboardingStatusRouter = require('./routes/onboardingStatus');
app.use('/api/saas/onboarding', authenticateTenant, onboardingStatusRouter);

// Agente de Voz -- Fase 2 del plan de voz en tiempo real (CLAUDE.md
// sección 108): activar/desactivar el número real de Telnyx por tenant,
// addon pago (autenticado, JWT).
const voiceAgentRouter = require('./routes/voiceAgentRoutes');
app.use('/api/saas/voice-agent', authenticateTenant, voiceAgentRouter);

// Dialer saliente de IA (ventas y cobranzas) -- addon de plan superior,
// reusa el número de Telnyx Voice ya provisionado arriba. Ver plan
// "Dialer saliente de IA" en elegant-pondering-babbage.md.
const dialerRouter = require('./routes/saas/dialerRoutes');
app.use('/api/saas/dialer', authenticateTenant, dialerRouter);

// El bot de WhatsApp (Baileys) participando en grupos -- ver CLAUDE.md
// sección 125. Addon pago, mismo patrón que el Agente de Voz. Solo
// aplica a bots Baileys (Meta Cloud/360dialog no exponen grupos).
const whatsappGroupRouter = require('./routes/saas/whatsappGroupRoutes');
app.use('/api/saas/whatsapp-groups', authenticateTenant, whatsappGroupRouter);

// 21 agosto 2026: Telnyx SMS/WhatsApp -- misma arquitectura de addon pago
// con compra real de número que el Agente de Voz, ver CLAUDE.md sección
// "Telnyx". Reemplaza la activación decorativa de /channels/telnyx/activate.
const telnyxSmsRouter = require('./routes/telnyxSmsRoutes');
app.use('/api/saas/telnyx-sms', authenticateTenant, telnyxSmsRouter);

// Buscador de Leads (21 octubre 2026) -- feature de plan PRO/ENTERPRISE,
// no addon aparte. Negocios locales vía Google Places API (oficial, en
// la prueba gratis), perfiles profesionales vía Apify/LinkedIn (API no
// oficial, solo con créditos ya comprados -- ver leadSearchService.js).
const leadSearchRouter = require('./routes/saas/leadSearchRoutes');
app.use('/api/saas/lead-search', authenticateTenant, leadSearchRouter);

// Multi-usuario por tenant (ver CLAUDE.md) -- gestión de equipo del
// dashboard (invitar/listar/revocar), solo el dueño real (requireTenantOwner
// dentro del router). Flujo público de aceptar invitación en /api/team-invite.
app.use('/api/saas/team', authenticateTenant, require('./routes/team'));

const telnyxWebhookRouter = require('./routes/telnyxWebhook');
app.use('/api/telnyx/webhook', telnyxWebhookRouter);

// WhatsApp Business Calling (upsell nuevo, separado del de SMS arriba)
const telnyxCallWebhookRouter = require('./routes/telnyxCallWebhook');
app.use('/api/telnyx/call-webhook', telnyxCallWebhookRouter);

// Voz en tiempo real vía Telnyx Conversation Relay -- Fase 0 (spike de
// validación, informe "ALEX IO Voz en Vivo", 17 agosto 2026). El webhook
// TeXML devuelve <Connect><ConversationRelay> apuntando al WebSocket de
// telnyxConversationRelayService.js (attachConversationRelayServer,
// llamado más abajo sobre el mismo `server` que ya usa Socket.IO).
const telnyxVoiceRelayRouter = require('./routes/telnyxVoiceRelay');
app.use('/api/telnyx/voice-relay', telnyxVoiceRelayRouter);

// Dialer saliente de IA -- webhook TeXML para el leg de llamada SALIENTE
// (originada por outboundDialerService.js), apunta al WS de
// dialerConversationRelayService.js (attachDialerRelayServer, arriba).
const telnyxDialerRelayRouter = require('./routes/telnyxDialerRelay');
app.use('/api/telnyx/dialer', telnyxDialerRelayRouter);

// 1 nov 2026: captura temporal (grabar+transcribir, sin IA) del código de
// verificación por voz de Meta sobre +13072068090 -- ver CLAUDE.md sección
// 159 y routes/telnyxMetaVerifyRelay.js para el detalle completo.
const telnyxMetaVerifyRelayRouter = require('./routes/telnyxMetaVerifyRelay');
app.use('/api/telnyx/meta-verify', telnyxMetaVerifyRelayRouter);

// 23 julio 2026: se quitó el express.raw() que estaba acá — nunca corrió
// (el express.json() global de arriba ya consumía el body; body-parser
// saltea parsers posteriores). El router usa req.rawBody del verify
// callback global, mismo mecanismo que Meta/TikTok/Discord.
const lineWebhookRouter = require('./routes/lineWebhook');
app.use('/api/line/webhook', lineWebhookRouter);

const kakaoWebhookRouter = require('./routes/kakaoWebhook');
app.use('/api/kakao/webhook', kakaoWebhookRouter);

const qqWebhookRouter = require('./routes/qqWebhook');
app.use('/api/qq/webhook', qqWebhookRouter);

const discordWebhookRouter = require('./routes/discordWebhook');
app.use('/api/discord/webhook', discordWebhookRouter);

// ── YCLOUD WEBHOOK (public — HMAC-SHA256 signature, no JWT) ──────────────────
const ycloudWebhookRouter = require('./routes/ycloudWebhook');
app.use('/api/webhooks/ycloud', ycloudWebhookRouter);

// ── ZERNIO WEBHOOK (public — HMAC-SHA256 signature via X-Zernio-Signature, no JWT) ──
const zernioWebhookRouter = require('./routes/zernioWebhook');
app.use('/api/webhooks/zernio', zernioWebhookRouter);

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

// ── ZERNIO (BSP unificado: WhatsApp/Instagram/Facebook, público callback + autenticado start) ──
// Público: GET /api/zernio/oauth/callback (Zernio redirige el navegador acá directo)
// Autenticado: POST /api/saas/zernio/oauth/start
const zernioOAuthCallbackRouter = require('./routes/zernioOAuthCallback');
app.use('/api/zernio', zernioOAuthCallbackRouter);
const zernioConnectAdminRouter = require('./routes/saas/zernioConnectAdmin');
app.use('/api/saas/zernio', authenticateTenant, zernioConnectAdminRouter);

// ── JARBI API (14 nov 2026): canal nuevo para la app Android/iPhone, no
// pasa por authenticateTenant (sesión de dashboard) -- tiene su propia
// API key (JARBI_API_KEY), comparada en tiempo constante adentro del router.
const jarbiApiRouter = require('./routes/saas/jarbiApiRoutes');
app.use('/api/jarbi', jarbiApiRouter);

// ============================================
// ENTERPRISE SAAS API - CONSOLIDATED (V5)
// ============================================

// 1. Unified SaaS Management Router
const saasRouter = require('./routes/saas');
const enterpriseRouter = require('./routes/leadsAndBroadcast');
const { router: whatsappRouter, restoreSessions } = require('./services/whatsappSaas');
const appointmentsRouter = require('./routes/appointments');
const coursesRouter = require('./routes/courses');
const quotesRouter = require('./routes/quotes');

app.use('/api/saas/appointments', authenticateTenant, tenantLimiter, appointmentsRouter); // Appointments Scheduling Module
app.use('/api/saas/courses', authenticateTenant, tenantLimiter, coursesRouter); // Course expiry reminders (FeBa)
app.use('/api/saas/quotes', authenticateTenant, tenantLimiter, quotesRouter); // Real-price quotes (Wolf/Franqui, Fase 1)
app.use('/api/saas', authenticateTenant, tenantLimiter, enterpriseRouter); // Prioritize Leads and Broadcast (NEW v5 system)
app.use('/api/saas', authenticateTenant, tenantLimiter, whatsappRouter);   // Prioritize WhatsApp SaaS
app.use('/api/saas', authenticateTenant, tenantLimiter, saasRouter);       // Fallback for other saas routes

// ── YCLOUD SAAS ROUTES (authenticated — Embedded Signup + bind) ──────────────
const ycloudSaasRouter = require('./routes/saas/ycloudRoutes');
app.use('/api/saas', authenticateTenant, tenantLimiter, ycloudSaasRouter);

// META OAUTH
const { metaConfigHandler, metaConnectHandler, metaDisconnectHandler, metaDisconnectAllHandler, metaPagesHandler } = require('./services/metaOAuth');
app.get('/api/saas/meta-config', authenticateTenant, metaConfigHandler);
app.post('/api/saas/meta-connect', authenticateTenant, metaConnectHandler);
app.delete('/api/saas/meta-disconnect-all', authenticateTenant, metaDisconnectAllHandler);
app.delete('/api/saas/meta-disconnect/:instanceId', authenticateTenant, metaDisconnectHandler);
app.get('/api/saas/meta-pages', authenticateTenant, metaPagesHandler);

// EMAIL WEBHOOK
const emailWebhook = require('./routes/webhooks-email');
app.use('/api/webhooks', emailWebhook);

// UnifyPort (TikTok y otros canales): el parser global ya captura req.rawBody
// en `verify`, que es lo que firma HMAC verifica. Fail-closed sin secreto.
app.use('/api/webhooks/unifyport', require('./routes/unifyportWebhook'));

// Alta/baja de cuentas de canal vía UnifyPort (QR). Requiere tenant autenticado.
app.use('/api/saas/unifyport', authenticateTenant, require('./routes/saas/unifyportRoutes'));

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
        top_endpoints: [...contadoresPorRuta.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 15)
            .map(([ruta, hits]) => ({ ruta, hits })),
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
    res.status(500).json({ error: safeError(error) });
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
    res.status(500).json({ error: safeError(error) });
  }
});

// POST PROFILE (PROTECTED)
app.post('/api/saas/profile', authenticateTenant, async (req, res) => {
  try {
    const tenantId = req.tenant?.id || req.auth?.tenantId;
    // SECURITY FIX (21 octubre 2026, auditoría externa Codex, hallazgo
    // crítico #1): antes expandía `...req.body` DESPUÉS de `id`, así que
    // un cliente podía mandar `{id: "<uuid-de-otro-tenant>", ...}` y
    // pisar el id confiable -- con supabaseAdmin (bypassa RLS) esto
    // permitía sobreescribir el perfil/plan/créditos de otro tenant.
    // Allowlist explícita de los únicos campos reales que manda el
    // frontend (OnboardingWizard.jsx) -- nunca se vuelve a aceptar `id`
    // ni ningún campo de facturación/entitlement desde el body.
    const { role_title, role_industry, work_context, onboarding_completed } = req.body || {};
    const updates = { id: tenantId, updated_at: new Date() };
    if (role_title !== undefined) updates.role_title = role_title;
    if (role_industry !== undefined) updates.role_industry = role_industry;
    if (work_context !== undefined) updates.work_context = work_context;
    if (onboarding_completed !== undefined) updates.onboarding_completed = !!onboarding_completed;

    const { error } = await supabase.from('profiles').upsert(updates);

    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: safeError(error) });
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

    // SECURITY FIX (21 octubre 2026, auditoría externa Codex, hallazgo
    // medio #4): sin `.eq('tenant_id', tenantId)` esto contaba los bots
    // de TODA la plataforma, no los del tenant autenticado -- cualquier
    // tenant podía inferir el tamaño total de la base de clientes.
    const { count: botCount } = await supabase
      .from('bots')
      .select('*', { count: 'exact', head: true })
      .eq('tenant_id', tenantId);

    res.json({
      plan: profile?.plans || { name: 'Free', max_bots: 3, max_messages_monthly: 1000 },
      usage: {
        messages_sent: 0, // Need to implement message logging
        bot_count: botCount || 0
      }
    });
  } catch (error) {
    res.status(500).json({ error: safeError(error) });
  }
});

// UPDATE/DELETE BOT — removed (task #35 refactor, Fase 0): these were dead
// code. `enterpriseRouter` (leadsAndBroadcast.js) is mounted above at
// `app.use('/api/saas', ...)` and never calls next() anywhere in that file,
// so its own PUT/DELETE /bots/:id always won — these two never actually
// ran in production. Confirmed with a real request trace before removal.

// LEADS: Handled by enterpriseRouter (leadsAndBroadcast.js) and saasRouter (saas.js)
// Removed duplicate routes that referenced non-existent lead_tags table

// TAGS: Handled by enterpriseRouter (leadsAndBroadcast.js) and saasRouter (saas.js)

// MEMORIES — protected, tenant-isolated
// MEMORIES — modular router mount
app.use('/api/memories', authenticateTenant, require('./routes/memories'));

// DEBUG endpoint — REMOVED (security audit: exposed internal system data)


console.log('✅ SAAS API Routes registered inline (V5)');

// 1 sep 2026: se sacó el mount de routes/payments.js -- confirmado
// (sesión "un solo precio real", ver CLAUDE.md) que era una tercera
// implementación de checkout/pagos completa y paralela a
// billingRoutes.js/webhooks-billing.js, con su propio set de precios
// ($29/$49/$99, distinto de los $39/$147/$297 reales). Sus webhooks de
// MercadoPago/PayPal estaban además shadowed -- montados en la misma
// ruta que webhooks-billing.js, que se registra antes y nunca llama a
// next(), así que ese código de webhooks nunca corría. billingRoutes.js
// ya cubre los 3 planes reales x los 3 medios de pago que de verdad
// funcionan (PayPal/MercadoPago/transferencia). Confirmado con grep que
// nada más en el server requiere este archivo antes de borrarlo.

// 21 agosto 2026: se sacó el mount de routes/livechat.js -- confirmado con
// grep completo de client/src que cero componentes lo llaman (el Live Chat
// real vive en routes/saas.js: /conversations, /leads, /messages,
// /messages/send, /instance/:id/pause, usados por LiveChat.jsx). El archivo
// tenía además 2 bugs reales sin impacto porque nunca se ejecutaba (firma
// incorrecta de alexBrain.generateResponse(), direction en minúscula
// inconsistente con el resto de la base) -- ver informe de sesión. Borrado.

// ── PUBLIC widget endpoint (no JWT — used by external widget.js on client sites) ──
// Validates tenant by tenantId in body + rate limits by IP
// 5 sep 2026 (auditoría externa, hallazgo real confirmado): el rate limit
// vivía en un Map de UN SOLO proceso -- con los 2 workers reales de
// producción (secciones 55/99), alguien podía esquivar el límite
// pegándole al otro worker (20 req/min por worker = 40 reales). Movido a
// un contador distribuido en Redis (incrementRateLimitCounter,
// services/redisService.js) -- mismo límite, ahora compartido de verdad
// entre todas las instancias.
const WIDGET_RATE_LIMIT_WINDOW_MS = 60000; // 1 minute
const WIDGET_RATE_LIMIT_MAX = 20; // max 20 requests per minute per key
const WIDGET_MAX_TEXT_LENGTH = 2000;
const WIDGET_MAX_HISTORY_LENGTH = 10;

app.post('/api/widget/message', async (req, res) => {
    try {
        const { text, senderId, tenantId, instanceId, history = [] } = req.body;
        if (!text || !text.trim()) return res.status(400).json({ error: 'text requerido' });
        if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });
        // SECURITY: Validate input lengths to prevent abuse
        if (text.length > WIDGET_MAX_TEXT_LENGTH) return res.status(400).json({ error: 'Texto demasiado largo' });

        // SECURITY: Rate limit by tenantId + IP, distribuido vía Redis
        const rateLimitKey = `widget_rl:${tenantId}:${req.ip}`;
        const count = await incrementRateLimitCounter(rateLimitKey, WIDGET_RATE_LIMIT_WINDOW_MS);
        if (count > WIDGET_RATE_LIMIT_MAX) {
            return res.status(429).json({ error: 'Demasiadas solicitudes, intentá en un momento.' });
        }

        // Verify tenant exists and has webchat enabled
        const { data: user, error: userErr } = await supabase
            .from('users')
            .select('id, plan, webchat_enabled, monthly_messages_used, monthly_message_limit, webchat_allowed_origins')
            .eq('id', tenantId)
            .single();

        if (userErr || !user) return res.status(404).json({ error: 'Tenant no encontrado' });
        if (!user.webchat_enabled) return res.status(403).json({ error: 'Módulo WebChat no activado' });

        // 31 jul 2026: whitelist opcional de dominios (sección 62 de
        // CLAUDE.md) -- sin esto, cualquiera que copie el
        // data-tenant-id/data-instance del <script> público de un tenant
        // (visible en el HTML de su propio sitio) puede embeberlo en OTRO
        // sitio y consumir su cuota de mensajes. NULL/vacío = sin
        // restricción (default, no rompe a nadie que ya tenga el widget
        // embebido sin haber configurado esto).
        if (Array.isArray(user.webchat_allowed_origins) && user.webchat_allowed_origins.length > 0) {
            const originHeader = req.headers.origin || req.headers.referer || '';
            let originHost = '';
            try { originHost = new URL(originHeader).hostname; } catch (_) { originHost = ''; }
            const allowed = user.webchat_allowed_origins.some(d => {
                const clean = String(d || '').replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
                return clean && (originHost === clean || originHost.endsWith(`.${clean}`));
            });
            if (!allowed) {
                console.warn(`[Widget] Origin no autorizado para tenant ${tenantId}: "${originHeader}"`);
                return res.status(403).json({ error: 'Este widget no está autorizado para este dominio.' });
            }
        }

        // 13 sep 2026 (auditoría externa Codex, P0 confirmado): este endpoint
        // validaba que `tenantId` existiera y tuviera WebChat activo, pero
        // nunca validaba que `instanceId` (también del body, controlado por
        // el cliente) le perteneciera a ESE tenant -- loadInstanceConfig()
        // solo filtra por instance_id, nunca por tenant. Un atacante con su
        // propio tenantId + el instanceId de OTRO tenant lograba que el
        // widget respondiera con el prompt/personalidad de ese otro bot,
        // atribuyendo el mensaje/lead/cuota al tenant del atacante. Se
        // reusa verifyInstanceOwnership() (ya probado en
        // routes/saas/whatsappGroupRoutes.js) en vez de tocar
        // loadInstanceConfig(), que tiene otros callers de confianza que
        // dependen de resolver sin una fila exacta (multi_*/discord_*/etc).
        const resolvedInstanceId = instanceId || `webchat_${tenantId}`;
        if (instanceId) {
            const { verifyInstanceOwnership } = require('./services/whatsapp/instanceOwnership');
            const owns = await verifyInstanceOwnership(instanceId, tenantId);
            if (!owns) {
                return res.status(404).json({ error: 'Instancia no encontrada' });
            }
        }

        // Check message limit -- atómico, ANTES de llamar a la IA (mismo
        // hallazgo del audit: el chequeo viejo leía un valor ya potencialmente
        // viejo y el incremento corría DESPUÉS de la IA, fire-and-forget, sin
        // await -- condición de carrera real). increment_message_counter()
        // reserva el cupo en la misma consulta atómica (server/sql/57_ATOMIC_MESSAGE_COUNTER.sql).
        const { data: counterRows, error: counterErr } = await supabase.rpc('increment_message_counter', { t_id: tenantId });
        const counterRow = Array.isArray(counterRows) ? counterRows[0] : counterRows;
        if (counterErr) {
            // Migración todavía no corrida en esta base -- no se rompe la
            // producción por eso, se cae al chequeo viejo (no atómico) con un
            // aviso fuerte en logs para correr la migración.
            console.error('🚨 [Widget] increment_message_counter no existe -- ¿corriste 57_ATOMIC_MESSAGE_COUNTER.sql? Fallback no atómico en uso.', counterErr.message);
            if (user.monthly_message_limit > 0 && user.monthly_messages_used >= user.monthly_message_limit) {
                return res.status(429).json({ reply: 'Lo siento, el servicio está temporalmente no disponible.' });
            }
            supabase.from('users').update({ monthly_messages_used: (user.monthly_messages_used || 0) + 1 }).eq('id', tenantId).then(() => {}).catch(() => {});
        } else if (counterRow?.allowed === false) {
            return res.status(429).json({ reply: 'Lo siento, el servicio está temporalmente no disponible.' });
        }

        // Call alexBrain
        const alexBrain = require('./services/alexBrain');
        const config = await require('./services/instanceLoader').loadInstanceConfig(resolvedInstanceId, tenantId).catch(() => null);

        // SECURITY: Limit history length to prevent token injection
        const safeHistory = Array.isArray(history) ? history.slice(-WIDGET_MAX_HISTORY_LENGTH) : [];

        // 2 agosto 2026: este endpoint (el widget embebible "WebChat B2B",
        // distinto del /api/webhooks/webchat interno) le contestaba al
        // cliente pero nunca guardaba nada en `messages` ni generaba un
        // lead -- a diferencia de TODOS los demás canales. Insert
        // fire-and-forget, mismo patrón que messageRouter.js/whatsappSaas.js.
        if (isSupabaseEnabled) {
            supabase.from('messages').insert({
                instance_id: resolvedInstanceId,
                tenant_id:   tenantId,
                remote_jid:  senderId || 'web_anon',
                direction:   'INBOUND',
                message_type: 'text',
                content:     `[web] ${text}`
            }).then(({ error }) => {
                if (error) console.warn('⚠️ [Widget] Error logueando INBOUND:', error.message);
            }).catch(() => {});
        }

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
                instanceId: resolvedInstanceId,
                customerId: senderId || 'web_anon',
                platform:   'webchat'
            }
        });

        const reply = result?.reply || result?.response || result?.text || 'Lo siento, no pude procesar tu mensaje.';

        // --- ALEX Inclusive: Adapt Response ---
        const adapted = inclusiveService.adaptResponse(reply, accessProfile);

        if (isSupabaseEnabled) {
            supabase.from('messages').insert({
                instance_id: resolvedInstanceId,
                tenant_id:   tenantId,
                remote_jid:  senderId || 'web_anon',
                direction:   'OUTBOUND',
                message_type: 'text',
                content:     `[web] ${adapted.text}`
            }).then(({ error }) => {
                if (error) console.warn('⚠️ [Widget] Error logueando OUTBOUND:', error.message);
            }).catch(() => {});

            // Mismo patrón que messageRouter.js/whatsappSaas.js: dispara la
            // extracción de lead en background con el historial completo
            // (incluye el turno actual, ya que `safeHistory` ya trae el
            // mensaje del usuario -- ver widget.js, que lo agrega ANTES de
            // mandar el request).
            require('./services/leadProcessor').processLeadAsync(
                tenantId,
                resolvedInstanceId,
                senderId || 'web_anon',
                [...safeHistory, { role: 'assistant', content: adapted.text }],
                'web'
            ).catch(e => console.warn('⚠️ [Widget] Lead process error:', e.message));
        }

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
        res.status(500).json({ error: safeError(err, 'No se pudo generar la vista previa de voz.') });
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

// ── Background job invocation (crons + processors) ───────────────────────────
// (extracted to lifecycle/backgroundJobs.js — task #35 refactor, no behavior
// change; only the invocation moved, not the underlying processor logic)
const backgroundJobs = require('./lifecycle/backgroundJobs');

// Correr diariamente a las 3am -- solo en la instancia principal (ver
// PROCESS_ROLE arriba). withLock() ya protege contra duplicación si dos
// instancias "primary" corrieran a la vez, pero un standby de backup ni
// siquiera debería registrar el cron.
if (IS_PRIMARY_PROCESS) {
    backgroundJobs.registerMetaTokenRefreshCron();
    backgroundJobs.registerDailyStressTestCron();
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

                // Reminders / follow-up agent / prompt refinement / pattern
                // learning processors — invocation extracted to
                // lifecycle/backgroundJobs.js (task #35 refactor).
                backgroundJobs.startBackgroundProcessors();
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
//
// 10 dic 2026: esta tabla nunca tuvo retención -- en ~5-6 meses de uptime
// acumuló 24.935 filas (insert-only, cada 10 min, para siempre) e
// infló a 5MB/~2MB de índices. No es un error de la base ni corrupción,
// es matemática simple (144 inserts/día sin límite) -- pero en un Nano de
// Supabase con Disk IO Budget ajustado, ese crecimiento sin freno sí
// contribuye. Se podaron las filas viejas a mano una vez (10 dic 2026,
// quedaron 4.158) y de acá en más se poda sola una vez por día (no en
// cada tick de 10 min -- si no, el propio DELETE sumaría IO en cada
// ciclo en vez de ahorrarlo).
let lastHeartbeatPruneDate = null;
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

        const today = new Date().toISOString().slice(0, 10);
        if (lastHeartbeatPruneDate !== today) {
            lastHeartbeatPruneDate = today;
            const retentionDays = Number(process.env.HEARTBEAT_RETENTION_DAYS || 14);
            const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
            supabase.from('system_heartbeats').delete().lt('created_at', cutoff).then(({ error }) => {
                if (error) console.warn(`⚠️ [HEARTBEAT-DB] no se pudo podar heartbeats viejos: ${error.message}`);
            });
        }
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

// ── Billing cron jobs (expiration + monthly reset) + session cleanup ─────────
// Solo en la instancia principal -- ver PROCESS_ROLE. Un backup no debe
// resetear límites mensuales ni expirar planes por su cuenta. Invocation
// extracted to lifecycle/backgroundJobs.js (task #35 refactor).
if (IS_PRIMARY_PROCESS) {
    backgroundJobs.startBillingAndCleanupCrons();
}

// ── Error tracking init + process-level shutdown/error handlers ──────────────
// (extracted to lifecycle/shutdown.js — task #35 refactor, no behavior change)
const { initErrorTracking, registerShutdownHandlers } = require('./lifecycle/shutdown');
initErrorTracking(app);
registerShutdownHandlers(server);
