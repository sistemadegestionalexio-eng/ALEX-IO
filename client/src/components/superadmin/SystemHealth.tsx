import React, { useState, useEffect, useCallback } from 'react';
import { Activity, Server, AlertTriangle, AlertOctagon, CheckCircle, RefreshCw, Cpu, Database, Sparkles, XCircle, Send, MessageSquare, DollarSign, Plus, Key, Ban, Copy } from 'lucide-react';
import api from '../../api';

// 17 julio 2026: chequeo en vivo de las 4 keys de IA configuradas en Render
// (nunca expone el valor de la key -- ver server/routes/adminRoutes.js,
// GET /api/admin/test-ai-providers) -- se agregó acá para poder confirmar
// con un click, sin curl/Postman, si "cargar saldo" realmente arregló cada
// proveedor.
const PROVIDER_LABELS = {
    openai: 'OpenAI (ChatGPT)',
    claude: 'Claude (Anthropic)',
    gemini: 'Gemini (Google)',
    deepseek: 'DeepSeek',
    minimax: 'MiniMax',
    openrouter: 'OpenRouter (contención final)'
};

export default function SystemHealth() {
    const [healthData, setHealthData] = useState(null);
    const [errorLogs, setErrorLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [autoRefresh, setAutoRefresh] = useState(true);
    const [aiResults, setAiResults] = useState(null);
    const [checkingAi, setCheckingAi] = useState(false);

    // 31 agosto 2026: reporte real del dueño -- un cliente mandó una nota
    // de voz y el bot respondió solo texto. Causa real (alexBrain.js,
    // LAYER "4. VOZ"): TTS de OpenAI se intenta SIEMPRE primero, sin
    // importar qué proveedor de texto respondió (hoy DeepSeek va primero
    // para el chat, ver PRIORITY), y si OpenAI TTS falla, alexBrain.js lo
    // marca "muerto" 1 hora entera -- degradación silenciosa a solo-texto
    // para TODOS los tenants durante ese tiempo. Este chequeo confirma
    // contra la cuenta REAL de Render (nunca expone la key) si eso es lo
    // que está pasando ahora mismo.
    const [ttsResult, setTtsResult] = useState(null);
    const [checkingTts, setCheckingTts] = useState(false);

    const checkOpenAiTts = async () => {
        setCheckingTts(true);
        try {
            const { data } = await api.get('/api/admin/test-openai-tts');
            setTtsResult(data);
        } catch (err) {
            alert('Error chequeando TTS de OpenAI: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingTts(false);
        }
    };

    const checkAIProviders = async () => {
        setCheckingAi(true);
        try {
            const { data } = await api.get('/api/admin/test-ai-providers');
            setAiResults(data.results);
        } catch (err) {
            alert('Error chequeando proveedores de IA: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingAi(false);
        }
    };

    // 21 agosto 2026: pedido explícito del dueño -- "yo hago una carga y
    // super admin sabe cuantos tengo, a medida que se vayan gastando me
    // avisa". Combina lo que el dueño carga a mano (única forma real de
    // saberlo -- casi ningún proveedor expone un API de saldo con una key
    // normal, ver server/services/aiCreditsService.js) con el gasto
    // ESTIMADO real (tokens×precio de lista, ya trackeado en
    // ai_usage_logs) para avisar cuando se está por acabar, distinguido
    // del diagnóstico de arriba ("funciona / no funciona").
    const [creditsSummary, setCreditsSummary] = useState(null);
    const [loadingCredits, setLoadingCredits] = useState(false);
    const [loadForm, setLoadForm] = useState({ provider: 'openai', amountUsd: '', note: '' });
    const [submittingLoad, setSubmittingLoad] = useState(false);

    const loadCreditsSummary = useCallback(async () => {
        setLoadingCredits(true);
        try {
            const { data } = await api.get('/api/admin/ai-credits/summary');
            setCreditsSummary(data);
        } catch (err) {
            console.error('Error cargando resumen de créditos de IA:', err);
        } finally {
            setLoadingCredits(false);
        }
    }, []);

    useEffect(() => { loadCreditsSummary(); }, [loadCreditsSummary]);

    // 20 octubre 2026: cola de aprobación del agente de Moltbook -- el
    // heartbeat autónomo (cada 30 min) solo REDACTA posts/comentarios acá,
    // nunca publica nada sin este Aprobar explícito (ver
    // moltbookAgentService.js -- publicar contenido público siempre
    // requiere permiso explícito).
    const [moltbookQueue, setMoltbookQueue] = useState([]);
    const [loadingMoltbook, setLoadingMoltbook] = useState(false);
    const [resolvingMoltbookId, setResolvingMoltbookId] = useState(null);
    const [runningMoltbookNow, setRunningMoltbookNow] = useState(false);

    const loadMoltbookQueue = useCallback(async () => {
        setLoadingMoltbook(true);
        try {
            const { data } = await api.get('/api/admin/moltbook/queue');
            setMoltbookQueue(data.items || []);
        } catch (err) {
            console.error('Error cargando la cola de Moltbook:', err);
        } finally {
            setLoadingMoltbook(false);
        }
    }, []);

    useEffect(() => { loadMoltbookQueue(); }, [loadMoltbookQueue]);

    // 21 octubre 2026: botón manual para no esperar hasta 30 min al
    // próximo ciclo del cron -- corre el heartbeat real dentro del
    // proceso (nunca publica nada solo, solo puede dejar drafts nuevos).
    const runMoltbookNow = async () => {
        setRunningMoltbookNow(true);
        try {
            // 21 octubre 2026: el backend ahora dispara el ciclo en
            // segundo plano y responde al toque (puede tardar hasta 1
            // min de verdad, con 10 búsquedas + varias llamadas de IA) --
            // avisamos y dejamos que el dueño refresque cuando quiera, en
            // vez de esperar acá y repetir el timeout de antes.
            const { data } = await api.post('/api/admin/moltbook/run-now');
            alert(data.note || 'Ciclo iniciado en segundo plano.');
        } catch (err) {
            alert('Error iniciando el ciclo: ' + (err.response?.data?.error || err.message));
        } finally {
            setRunningMoltbookNow(false);
        }
    };

    const resolveMoltbookItem = async (id, action) => {
        setResolvingMoltbookId(id);
        try {
            await api.post(`/api/admin/moltbook/queue/${id}/resolve`, { action });
        } catch (err) {
            alert('Error: ' + (err.response?.data?.error || err.message));
        } finally {
            // 21 octubre 2026: refrescar también en el catch -- antes, si
            // publicar fallaba (400 real de Moltbook), la tarjeta se
            // quedaba mostrando "pending" aunque el backend ya la hubiera
            // marcado "failed" con el error real guardado.
            await loadMoltbookQueue();
            setResolvingMoltbookId(null);
        }
    };

    const [moltbookDiagnostics, setMoltbookDiagnostics] = useState(null);
    const [checkingMoltbookDiagnostics, setCheckingMoltbookDiagnostics] = useState(false);

    const checkMoltbookDiagnostics = async () => {
        setCheckingMoltbookDiagnostics(true);
        try {
            const { data } = await api.get('/api/admin/moltbook/diagnostics');
            setMoltbookDiagnostics(data.result);
        } catch (err) {
            alert('Error en el diagnóstico: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingMoltbookDiagnostics(false);
        }
    };

    // 21 octubre 2026: a pedido del dueño -- ver, post por post, el hilo
    // completo en vivo (nuestro comentario + los de otros bots).
    const [moltbookThreads, setMoltbookThreads] = useState(null);
    const [loadingMoltbookThreads, setLoadingMoltbookThreads] = useState(false);

    const loadMoltbookThreads = async () => {
        setLoadingMoltbookThreads(true);
        try {
            const { data } = await api.get('/api/admin/moltbook/post-comments');
            setMoltbookThreads(data.threads || []);
        } catch (err) {
            alert('Error leyendo los hilos: ' + (err.response?.data?.error || err.message));
        } finally {
            setLoadingMoltbookThreads(false);
        }
    };

    // 21 octubre 2026: bloquear un autor marcado como ruido -- nunca
    // modera nada en Moltbook mismo, solo filtra sus comentarios de esta
    // vista y evita que el heartbeat lo vuelva a considerar.
    const [blockingAuthor, setBlockingAuthor] = useState(null);

    const blockMoltbookAuthorHandler = async (authorName, reason) => {
        if (!window.confirm(`¿Bloquear a "${authorName}"? Sus comentarios van a dejar de verse acá y el agente ya no va a considerar sus posts.`)) return;
        setBlockingAuthor(authorName);
        try {
            await api.post('/api/admin/moltbook/blocked-authors', { authorName, reason });
            await loadMoltbookThreads();
        } catch (err) {
            alert('Error bloqueando al autor: ' + (err.response?.data?.error || err.message));
        } finally {
            setBlockingAuthor(null);
        }
    };

    const submitCreditLoad = async () => {
        const amountUsd = Number(loadForm.amountUsd);
        if (!amountUsd || amountUsd <= 0) return;
        setSubmittingLoad(true);
        try {
            await api.post('/api/admin/ai-credits/load', { provider: loadForm.provider, amountUsd, note: loadForm.note || undefined });
            setLoadForm({ provider: loadForm.provider, amountUsd: '', note: '' });
            loadCreditsSummary();
        } catch (err) {
            alert('Error registrando la carga: ' + (err.response?.data?.error || err.message));
        } finally {
            setSubmittingLoad(false);
        }
    };

    // 4 oct 2026 (API motor, Etapa 3): Puentes Globales no tiene login en
    // el dashboard (server-to-server puro) -- esto es la única forma real
    // de generar/revocar sus API keys. plainKey SOLO se muestra una vez,
    // justo después de generarla -- no se guarda ni se puede volver a leer.
    const ENGINE_KEY_STORAGE_KEY = 'alexio_just_generated_engine_key';

    // 4 oct 2026: la 3ra vuelta de este bug -- las 2 veces anteriores
    // arreglaban por qué el ESTADO DE REACT se limpiaba (ver notas de
    // abajo), pero un estado de React NUNCA sobrevive un reload de
    // página (el banner de "Reinicia para actualizar" que tiene este
    // mismo dashboard, o un F5 sin querer, lo borran igual sin que el
    // código de este componente tenga ninguna culpa). Confirmado en vivo
    // por el dueño: la clave se perdía de nuevo incluso con los 2 fixes
    // anteriores ya desplegados. Fix real esta vez: justGeneratedKey se
    // guarda también en sessionStorage (sobrevive un reload de la
    // pestaña, se borra solo al cerrarla) -- el estado inicial de React
    // se lee de ahí, así que un reload accidental ya no pierde nada.
    // Además, ahora se copia sola al portapapeles apenas se genera (no
    // depende de que el dueño llegue a tocar ningún botón a tiempo) --
    // best-effort, puede fallar según el navegador, por eso el cuadro
    // visual persistido sigue siendo el respaldo real.
    const [engineTenantId, setEngineTenantId] = useState('');
    const [engineKeys, setEngineKeys] = useState(null);
    const [loadingEngineKeys, setLoadingEngineKeys] = useState(false);
    const [engineKeyLabel, setEngineKeyLabel] = useState('');
    const [generatingEngineKey, setGeneratingEngineKey] = useState(false);
    const [justGeneratedKey, setJustGeneratedKeyState] = useState(() => {
        try { return sessionStorage.getItem(ENGINE_KEY_STORAGE_KEY) || null; } catch (_) { return null; }
    });
    const [engineKeyCopied, setEngineKeyCopied] = useState(false);
    const [engineKeyAutoCopied, setEngineKeyAutoCopied] = useState(false);

    const persistGeneratedKey = (value) => {
        setJustGeneratedKeyState(value);
        try {
            if (value) sessionStorage.setItem(ENGINE_KEY_STORAGE_KEY, value);
            else sessionStorage.removeItem(ENGINE_KEY_STORAGE_KEY);
        } catch (_) { /* sessionStorage puede fallar en modo privado -- el estado de React sigue funcionando igual para esta misma carga de página */ }
    };

    const loadEngineKeys = async () => {
        if (!engineTenantId.trim()) return;
        setLoadingEngineKeys(true);
        try {
            const { data } = await api.get(`/api/superadmin/engine-api-keys/${engineTenantId.trim()}`);
            setEngineKeys(data.keys);
        } catch (err) {
            alert('Error cargando claves: ' + (err.response?.data?.error || err.message));
        } finally {
            setLoadingEngineKeys(false);
        }
    };

    const generateEngineKey = async () => {
        if (!engineTenantId.trim()) return;
        setGeneratingEngineKey(true);
        try {
            const { data } = await api.post('/api/superadmin/engine-api-keys', { tenantId: engineTenantId.trim(), label: engineKeyLabel || undefined });
            persistGeneratedKey(data.plain_key);
            setEngineKeyLabel('');
            let autoCopied = false;
            try { await navigator.clipboard.writeText(data.plain_key); autoCopied = true; } catch (_) { /* best-effort, el cuadro persistido es el respaldo real */ }
            setEngineKeyAutoCopied(autoCopied);
            await loadEngineKeys();
        } catch (err) {
            alert('Error generando la clave: ' + (err.response?.data?.error || err.message));
        } finally {
            setGeneratingEngineKey(false);
        }
    };

    const toggleEngineKey = async (keyId, active) => {
        try {
            await api.patch(`/api/superadmin/engine-api-keys/${keyId}`, { active });
            await loadEngineKeys();
        } catch (err) {
            alert('Error actualizando la clave: ' + (err.response?.data?.error || err.message));
        }
    };

    const copyGeneratedKey = async () => {
        if (!justGeneratedKey) return;
        try {
            await navigator.clipboard.writeText(justGeneratedKey);
            setEngineKeyCopied(true);
            setTimeout(() => setEngineKeyCopied(false), 2500);
        } catch (err) {
            alert('No se pudo copiar automáticamente -- seleccioná el texto a mano y copialo (Ctrl+C).');
        }
    };

    // 23 julio 2026: mismo patrón que checkAIProviders -- confirmar en vivo
    // si TELEGRAM_BOT_TOKEN está cargado en Render y si el webhook del bot
    // compartido sigue registrado, sin exponer el token (ver
    // server/routes/adminRoutes.js, GET /api/admin/test-telegram).
    const [telegramResult, setTelegramResult] = useState(null);
    const [checkingTelegram, setCheckingTelegram] = useState(false);

    const checkTelegram = async () => {
        setCheckingTelegram(true);
        try {
            const { data } = await api.get('/api/admin/test-telegram');
            setTelegramResult(data.result);
        } catch (err) {
            alert('Error chequeando Telegram: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingTelegram(false);
        }
    };

    // 23 julio 2026: mismo patrón -- confirmar en vivo DISCORD_BOT_TOKEN/
    // DISCORD_PUBLIC_KEY sin exponerlos (ver server/routes/adminRoutes.js,
    // GET /api/admin/test-discord).
    const [discordResult, setDiscordResult] = useState(null);
    const [checkingDiscord, setCheckingDiscord] = useState(false);

    const checkDiscord = async () => {
        setCheckingDiscord(true);
        try {
            const { data } = await api.get('/api/admin/test-discord');
            setDiscordResult(data.result);
        } catch (err) {
            alert('Error chequeando Discord: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingDiscord(false);
        }
    };

    // 31 julio 2026: mismo patrón -- confirmar en vivo TELNYX_API_KEY/
    // TELNYX_PHONE_NUMBER/TELNYX_PUBLIC_KEY sin exponerlos (ver
    // server/routes/adminRoutes.js, GET /api/admin/test-telnyx).
    const [telnyxResult, setTelnyxResult] = useState(null);
    const [checkingTelnyx, setCheckingTelnyx] = useState(false);

    const checkTelnyx = async () => {
        setCheckingTelnyx(true);
        try {
            const { data } = await api.get('/api/admin/test-telnyx');
            setTelnyxResult(data.result);
        } catch (err) {
            alert('Error chequeando Telnyx: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingTelnyx(false);
        }
    };

    // 22 octubre 2026: mismo patrón -- confirmar en vivo YCLOUD_API_KEY
    // (listando las WABAs reales de la cuenta) sin exponer el valor de la
    // key (ver server/routes/adminRoutes.js, GET /api/admin/test-ycloud).
    const [ycloudResult, setYcloudResult] = useState(null);
    const [checkingYcloud, setCheckingYcloud] = useState(false);

    const checkYcloud = async () => {
        setCheckingYcloud(true);
        try {
            const { data } = await api.get('/api/admin/test-ycloud');
            setYcloudResult(data.result);
        } catch (err) {
            alert('Error chequeando YCloud: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingYcloud(false);
        }
    };

    // 10 septiembre 2026: mismo patrón -- confirmar en vivo ZERNIO_API_KEY
    // (y que la cuenta de Zernio esté sana, corriendo la misma
    // ensureZernioProfile() real que usa producción) sin exponer el valor
    // de la key (ver server/routes/adminRoutes.js, GET /api/admin/test-zernio).
    const [zernioResult, setZernioResult] = useState(null);
    const [checkingZernio, setCheckingZernio] = useState(false);

    const checkZernio = async () => {
        setCheckingZernio(true);
        try {
            const { data } = await api.get('/api/admin/test-zernio');
            setZernioResult(data.result);
        } catch (err) {
            alert('Error chequeando Zernio: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingZernio(false);
        }
    };

    // 3 agosto 2026: disparar el Agente de Seguimiento a mano dentro del
    // proceso real del servidor, sin esperar el cron de 6hs -- el envío
    // por Baileys necesita el socket WebSocket vivo, que solo existe en
    // memoria del proceso real (ver server/routes/adminRoutes.js, POST
    // /api/admin/trigger-followup).
    const [triggeringFollowUp, setTriggeringFollowUp] = useState(false);
    const [followUpTriggerResult, setFollowUpTriggerResult] = useState(null);

    const triggerFollowUp = async () => {
        setTriggeringFollowUp(true);
        setFollowUpTriggerResult(null);
        try {
            const { data } = await api.post('/api/admin/trigger-followup');
            setFollowUpTriggerResult(data);
        } catch (err) {
            setFollowUpTriggerResult({ success: false, error: err.response?.data?.error || err.message });
        } finally {
            setTriggeringFollowUp(false);
        }
    };

    // 25 julio 2026: reparar el webhook de Meta a nivel de app cuando el
    // panel de Meta queda inaccesible por permisos de cuenta/Business.
    // (Re)suscribe page+instagram al campo `messages` con la callback URL
    // via Graph API, usando el app token. Ver server/routes/adminRoutes.js,
    // POST /api/admin/meta-webhook-fix.
    const [metaWebhookResult, setMetaWebhookResult] = useState(null);
    const [fixingMetaWebhook, setFixingMetaWebhook] = useState(false);

    const fixMetaWebhook = async () => {
        setFixingMetaWebhook(true);
        setMetaWebhookResult(null);
        try {
            const { data } = await api.post('/api/admin/meta-webhook-fix');
            setMetaWebhookResult(data.result);
        } catch (err) {
            alert('Error reparando webhook de Meta: ' + (err.response?.data?.error || err.message));
        } finally {
            setFixingMetaWebhook(false);
        }
    };

    // 29 agosto 2026: registrar/actualizar el webhook único de Zernio
    // (WhatsApp/Instagram/Facebook) directo por su API, sin curl/dashboard.
    // Ver server/routes/adminRoutes.js, POST /api/admin/zernio-webhook-register.
    const [zernioWebhookResult, setZernioWebhookResult] = useState(null);
    const [registeringZernioWebhook, setRegisteringZernioWebhook] = useState(false);

    const registerZernioWebhook = async () => {
        setRegisteringZernioWebhook(true);
        setZernioWebhookResult(null);
        try {
            const { data } = await api.post('/api/admin/zernio-webhook-register');
            setZernioWebhookResult(data);
        } catch (err) {
            setZernioWebhookResult({ success: false, error: err.response?.data?.error || err.message, detail: err.response?.data?.detail });
        } finally {
            setRegisteringZernioWebhook(false);
        }
    };

    // 18 julio 2026: mismo patrón que checkAIProviders -- confirmar en vivo
    // si el token de HubSpot/GHL que un tenant guardó realmente funciona
    // contra la API real, sin curl/Postman. Crea un contacto de PRUEBA
    // claramente marcado (ver server/routes/adminRoutes.js, POST
    // /api/admin/test-crm-sync) -- el token nunca sale del backend.
    const [crmInstanceId, setCrmInstanceId] = useState('');
    const [crmResults, setCrmResults] = useState(null);
    const [checkingCrm, setCheckingCrm] = useState(false);

    const checkCrmSync = async () => {
        if (!crmInstanceId.trim()) return;
        setCheckingCrm(true);
        setCrmResults(null);
        try {
            const { data } = await api.post('/api/admin/test-crm-sync', { instanceId: crmInstanceId.trim() });
            setCrmResults(data);
        } catch (err) {
            alert('Error chequeando sync CRM: ' + (err.response?.data?.error || err.message));
        } finally {
            setCheckingCrm(false);
        }
    };

    // 17 agosto 2026: pedido explícito del dueño -- disparo manual del test
    // de estrés diario (alucinación/contexto, latencia, frustración/handoff,
    // salud de Supabase/Redis/proveedores de IA) sin esperar al cron de las
    // 4am, más las últimas corridas guardadas para ver tendencia. Ver
    // server/routes/adminRoutes.js, GET/POST /api/admin/daily-stress-test-*.
    const [stressTestResult, setStressTestResult] = useState(null);
    const [runningStressTest, setRunningStressTest] = useState(false);
    const [stressTestHistory, setStressTestHistory] = useState([]);

    const loadStressTestHistory = useCallback(async () => {
        try {
            const { data } = await api.get('/api/admin/daily-stress-test-history?limit=10');
            setStressTestHistory(data.results || []);
        } catch (err) {
            // Silencioso -- no bloquea el resto del panel si todavía no
            // corrió la migración 38 en Supabase.
        }
    }, []);

    const runStressTestNow = async () => {
        setRunningStressTest(true);
        setStressTestResult(null);
        try {
            const { data } = await api.post('/api/admin/daily-stress-test-run-now');
            setStressTestResult(data.result);
            loadStressTestHistory();
        } catch (err) {
            setStressTestResult({ overall_status: 'error', error: err.response?.data?.error || err.message });
        } finally {
            setRunningStressTest(false);
        }
    };

    useEffect(() => { loadStressTestHistory(); }, [loadStressTestHistory]);

    const loadData = useCallback(async () => {
        try {
            // 20 agosto 2026: /health/ready exige ADMIN_HEALTH_TOKEN (secreto de
            // servidor para monitoreo externo, nunca debe viajar al navegador) --
            // este panel, ya autenticado por JWT+SUPERADMIN, usa el endpoint
            // espejo /api/admin/health en vez de intentar mandar ese token.
            const [healthRes, errorsRes] = await Promise.all([
                api.get('/api/admin/health'),
                // GET /api/admin/bot-errors todavía no existe -- placeholder
                // intencional, cae a lista vacía sin romper el resto del panel.
                api.get('/api/admin/bot-errors').catch(() => ({ data: { data: [] } }))
            ]);
            
            setHealthData(healthRes.data);
            setErrorLogs(errorsRes.data?.data || []);
        } catch (err) {
            console.error('Error cargando system health:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        let interval;
        if (autoRefresh) {
            interval = setInterval(loadData, 30000);
        }
        return () => clearInterval(interval);
    }, [autoRefresh, loadData]);

    const handleMarkResolved = async (id) => {
        try {
            await api.patch(`/api/admin/bot-errors/${id}`, { resolved: true });
            loadData();
        } catch (err) {
            alert('Error al marcar como resuelto');
        }
    };

    if (loading && !healthData) return <div className="p-8 text-center text-slate-400">Cargando métricas de salud...</div>;
    if (!healthData) return <div className="p-8 text-center text-red-400">No se pudo conectar al endpoint de salud.</div>;

    const { bots, memory, instances, uptime_seconds, checks, version } = healthData;
    const criticalUnresolved = errorLogs.filter(e => e.critical && !e.resolved).length;

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center mb-4">
                <div className="flex items-center gap-3">
                    <h2 className="text-2xl font-black text-white flex items-center gap-2">
                        <Activity className="text-amber-500" /> Salud del Sistema
                    </h2>
                    <span className="text-xs bg-slate-800 text-amber-400 font-mono px-2.5 py-1 rounded-md border border-amber-500/30 font-bold">
                        v{version || '5.0.0'}
                    </span>
                </div>
                <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm text-slate-400 cursor-pointer">
                        <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} className="rounded bg-slate-800 border-slate-700 text-amber-500 focus:ring-amber-500" />
                        Auto-refresh (30s)
                    </label>
                    <button onClick={loadData} className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded transition-colors" title="Refrescar" aria-label="Refrescar">
                        <RefreshCw size={18} />
                    </button>
                </div>
            </div>

            {/* Tarjetas de Resumen */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <div className="bg-slate-900 border border-slate-700 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-slate-400 text-xs font-bold uppercase mb-1">Uptime Worker</p>
                        <p className="text-lg font-black text-white">{Math.floor((uptime_seconds || 0) / 3600)}h {Math.floor(((uptime_seconds || 0) % 3600) / 60)}m</p>
                    </div>
                    <Server className="text-slate-500 opacity-50" size={26} />
                </div>
                
                <div className="bg-slate-900 border border-emerald-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-emerald-400 text-xs font-bold uppercase mb-1">Bots Activos</p>
                        <p className="text-lg font-black text-white">{bots?.active || 0} / {bots?.total || 0}</p>
                    </div>
                    <CheckCircle className="text-emerald-500 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-red-900/50 p-4 rounded-xl flex items-center justify-between relative overflow-hidden">
                    <div className="relative z-10">
                        <p className="text-red-400 text-xs font-bold uppercase mb-1">Alertas Críticas</p>
                        <p className="text-lg font-black text-white">{criticalUnresolved}</p>
                    </div>
                    <AlertOctagon className={`text-red-500 absolute right-3 top-1/2 -translate-y-1/2 opacity-50 ${criticalUnresolved > 0 ? 'animate-pulse' : ''}`} size={26} />
                </div>

                <div className="bg-slate-900 border border-slate-700 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-slate-400 text-xs font-bold uppercase mb-1">Memoria (RSS)</p>
                        <p className="text-lg font-black text-white">{memory?.rss_mb || 0} MB</p>
                    </div>
                    <Cpu className="text-blue-500 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-indigo-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-indigo-400 text-xs font-bold uppercase mb-1">Supabase DB</p>
                        <p className="text-lg font-black text-white">{checks?.supabase?.latency_ms !== undefined ? `${checks.supabase.latency_ms} ms` : 'N/A'}</p>
                    </div>
                    <Database className="text-indigo-400 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-amber-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-amber-400 text-xs font-bold uppercase mb-1">Redis Cache</p>
                        <p className="text-lg font-black text-white">{checks?.redis?.latency_ms !== undefined ? `${checks.redis.latency_ms} ms` : checks?.redis?.status || 'N/A'}</p>
                    </div>
                    <Activity className="text-amber-400 opacity-50" size={26} />
                </div>
            </div>

            {/* Diagnóstico de Proveedores de IA */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Sparkles size={16} className="text-amber-400" />
                        <h3 className="font-bold text-white text-sm">Proveedores de IA (OpenAI / Claude / Gemini / DeepSeek / MiniMax)</h3>
                    </div>
                    <button
                        onClick={checkAIProviders}
                        disabled={checkingAi}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingAi ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4">
                    {!aiResults ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para probar cada key real contra su API, sin exponer el valor.</p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                            {Object.entries(aiResults).map(([provider, result]) => (
                                <div key={provider} className={`p-3 rounded-lg border ${result.ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-red-950/40 border-red-900'}`}>
                                    <div className="flex items-center gap-2 mb-1">
                                        {result.ok ? <CheckCircle size={14} className="text-emerald-400" /> : <XCircle size={14} className="text-red-400" />}
                                        <span className="text-xs font-bold text-white">{PROVIDER_LABELS[provider] || provider}</span>
                                    </div>
                                    <p className={`text-[11px] ${result.ok ? 'text-emerald-400' : 'text-red-400'} break-words`}>
                                        {result.ok ? (result.sample || 'OK') : result.error}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de Voz (TTS) -- OpenAI */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-sky-400" />
                        <h3 className="font-bold text-white text-sm">Voz (TTS) -- OpenAI</h3>
                    </div>
                    <button
                        onClick={checkOpenAiTts}
                        disabled={checkingTts}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingTts ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4 space-y-3">
                    {!ttsResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si una nota de voz real generaría audio ahora mismo, o si se está degradando a solo-texto en silencio.</p>
                    ) : (
                        <>
                            <div className={`p-3 rounded-lg border ${ttsResult.circuitState?.openaiTtsDead ? 'bg-red-950/40 border-red-900' : 'bg-emerald-950/40 border-emerald-900'}`}>
                                <div className="flex items-center gap-2 mb-1">
                                    {ttsResult.circuitState?.openaiTtsDead ? <XCircle size={14} className="text-red-400" /> : <CheckCircle size={14} className="text-emerald-400" />}
                                    <span className="text-xs font-bold text-white">Circuit breaker interno</span>
                                </div>
                                <p className={`text-[11px] ${ttsResult.circuitState?.openaiTtsDead ? 'text-red-400' : 'text-emerald-400'}`}>
                                    {ttsResult.circuitState?.openaiTtsDead
                                        ? `Marcado como caído (degradando a solo-texto durante 1h). Último error: ${ttsResult.circuitState?.lastError?.reason || 'desconocido'} (${ttsResult.circuitState?.lastError?.timestamp || ''})`
                                        : 'Sano -- no está en cooldown por una falla previa.'}
                                </p>
                            </div>
                            <div className={`p-3 rounded-lg border ${ttsResult.liveTest?.ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-red-950/40 border-red-900'}`}>
                                <div className="flex items-center gap-2 mb-1">
                                    {ttsResult.liveTest?.ok ? <CheckCircle size={14} className="text-emerald-400" /> : <XCircle size={14} className="text-red-400" />}
                                    <span className="text-xs font-bold text-white">Prueba real ahora (voz "onyx")</span>
                                </div>
                                <p className={`text-[11px] ${ttsResult.liveTest?.ok ? 'text-emerald-400' : 'text-red-400'} break-words`}>
                                    {ttsResult.liveTest?.ok ? `Audio generado OK (${ttsResult.liveTest.audioBytes} bytes)` : ttsResult.liveTest?.error}
                                </p>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Créditos de IA -- cuánto cargaste vs. cuánto gastó cada proveedor */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <DollarSign size={16} className="text-emerald-400" />
                        <h3 className="font-bold text-white text-sm">Créditos de IA</h3>
                    </div>
                    <button
                        onClick={loadCreditsSummary}
                        disabled={loadingCredits}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {loadingCredits ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        Refrescar
                    </button>
                </div>
                <div className="p-4 space-y-4">
                    <p className="text-[11px] text-slate-500">
                        "Cargado" es lo que registrás vos a mano cada vez que le agregás saldo a una cuenta (ningún proveedor,
                        salvo DeepSeek, expone un API de saldo real con una key normal). "Gastado" es una ESTIMACIÓN por
                        tokens×precio de lista, no el número exacto que factura el proveedor. Claude no se trackea
                        automáticamente todavía -- cargalo igual para al menos ver cuánto le metiste.
                    </p>

                    {creditsSummary?.providers && (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {Object.entries(creditsSummary.providers).map(([provider, info]) => {
                                const isLow = (info.loaded > 0 && info.lowBalance) || info.lowBalanceReal;
                                return (
                                    <div key={provider} className={`p-3 rounded-lg border ${isLow ? 'bg-amber-950/40 border-amber-800' : 'bg-slate-800/50 border-slate-700'}`}>
                                        <div className="flex items-center justify-between mb-1.5">
                                            <span className="text-xs font-bold text-white capitalize">{PROVIDER_LABELS[provider] || provider}</span>
                                            {isLow && <span className="text-[10px] font-bold text-amber-400">⚠️ SALDO BAJO</span>}
                                        </div>
                                        {info.loaded > 0 ? (
                                            <div className="text-[11px] text-slate-300 space-y-0.5">
                                                <p>Cargado: <span className="font-mono text-white">${info.loaded.toFixed(2)}</span></p>
                                                <p>Gastado (estimado{info.autoSpendTracked ? '' : ' -- N/A'}): <span className="font-mono text-white">${info.spentEstimate.toFixed(4)}</span></p>
                                                <p>Resta (estimado): <span className={`font-mono font-bold ${isLow ? 'text-amber-400' : 'text-emerald-400'}`}>${info.remainingEstimate?.toFixed(2)}</span></p>
                                            </div>
                                        ) : (
                                            <p className="text-[11px] text-slate-500 italic">Sin carga registrada todavía.</p>
                                        )}
                                        {provider === 'deepseek' && info.realBalance && (
                                            info.realBalance.ok ? (
                                                <p className="text-[11px] text-sky-400 mt-1 border-t border-slate-700 pt-1">
                                                    Balance REAL (DeepSeek): {info.realBalance.currency} {info.realBalance.totalBalance?.toFixed(2)}
                                                    {!info.realBalance.isAvailable && ' -- insuficiente para llamadas'}
                                                </p>
                                            ) : (
                                                <p className="text-[11px] text-slate-500 mt-1 border-t border-slate-700 pt-1">Balance real: {info.realBalance.error}</p>
                                            )
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-slate-800">
                        <div>
                            <label className="block text-[10px] text-slate-500 uppercase mb-1">Proveedor</label>
                            <select
                                value={loadForm.provider}
                                onChange={(e) => setLoadForm({ ...loadForm, provider: e.target.value })}
                                className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                            >
                                {Object.keys(PROVIDER_LABELS).map(p => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-[10px] text-slate-500 uppercase mb-1">Monto cargado (USD)</label>
                            <input
                                type="number" step="0.01" min="0.01"
                                value={loadForm.amountUsd}
                                onChange={(e) => setLoadForm({ ...loadForm, amountUsd: e.target.value })}
                                placeholder="20.00"
                                className="w-24 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                        <div className="flex-1 min-w-[140px]">
                            <label className="block text-[10px] text-slate-500 uppercase mb-1">Nota (opcional)</label>
                            <input
                                type="text"
                                value={loadForm.note}
                                onChange={(e) => setLoadForm({ ...loadForm, note: e.target.value })}
                                placeholder="ej: recarga mensual"
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                        <button
                            onClick={submitCreditLoad}
                            disabled={submittingLoad || !loadForm.amountUsd}
                            className="text-xs bg-emerald-800 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {submittingLoad ? <RefreshCw size={12} className="animate-spin" /> : <Plus size={12} />}
                            Registrar carga
                        </button>
                    </div>
                </div>
            </div>

            {/* Agente de Moltbook -- redacta solo, nunca publica sin tu Aprobar explícito */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-orange-400" />
                        <h3 className="font-bold text-white text-sm">Agente de Moltbook</h3>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={runMoltbookNow}
                            disabled={runningMoltbookNow}
                            className="text-xs bg-orange-800 hover:bg-orange-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {runningMoltbookNow ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                            Correr ahora
                        </button>
                        <button
                            onClick={checkMoltbookDiagnostics}
                            disabled={checkingMoltbookDiagnostics}
                            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {checkingMoltbookDiagnostics ? <RefreshCw size={12} className="animate-spin" /> : <AlertTriangle size={12} />}
                            Diagnóstico
                        </button>
                        <button
                            onClick={loadMoltbookThreads}
                            disabled={loadingMoltbookThreads}
                            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {loadingMoltbookThreads ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                            Ver hilos
                        </button>
                        <button
                            onClick={loadMoltbookQueue}
                            disabled={loadingMoltbook}
                            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {loadingMoltbook ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                            Refrescar
                        </button>
                    </div>
                </div>
                <div className="p-4 space-y-3">
                    <p className="text-[11px] text-slate-500">
                        El agente "alexio" busca y redacta posts/comentarios cada 30 min (o al tocar "Correr ahora"), pero
                        nunca los publica solo -- revisá y aprobá o rechazá cada uno acá. Los pendientes vencen a las 72hs
                        sin resolver. Un ítem "failed" se puede reintentar.
                    </p>

                    {moltbookDiagnostics && (
                        <pre className="text-[10px] text-slate-400 bg-slate-950 border border-slate-700 rounded-lg p-2 overflow-x-auto whitespace-pre-wrap">
                            {JSON.stringify(moltbookDiagnostics, null, 2)}
                        </pre>
                    )}

                    {moltbookThreads && (
                        <div className="space-y-2">
                            <p className="text-[10px] text-slate-500 uppercase font-bold">
                                Hilos en vivo ({moltbookThreads.length} posts)
                            </p>
                            {moltbookThreads.map((thread) => (
                                <div key={thread.postId} className="p-3 rounded-lg border border-slate-700 bg-slate-950 space-y-1.5">
                                    <p className="text-xs font-bold text-white">{thread.title || '(sin título)'}</p>
                                    {thread.error && (
                                        <p className="text-[10px] text-red-400">Error: {thread.error}</p>
                                    )}
                                    {!thread.error && thread.comments.length === 0 && (
                                        <p className="text-[10px] text-slate-500 italic">Sin comentarios todavía.</p>
                                    )}
                                    {thread.comments.map((c, i) => (
                                        <p key={i} className={`text-[11px] ${c.isOurs ? 'text-orange-300' : 'text-slate-400'}`}>
                                            <span className="font-bold">{c.isOurs ? 'ALEX IO' : c.author}:</span> {c.content}
                                        </p>
                                    ))}
                                    {thread.hiddenCount > 0 && (
                                        <p className="text-[10px] text-slate-600 italic">
                                            {thread.hiddenCount} comentario(s) de autores bloqueados, ocultos.
                                        </p>
                                    )}
                                    {thread.noiseSuggestions?.length > 0 && (
                                        <div className="mt-1 pt-2 border-t border-slate-800 space-y-1">
                                            <p className="text-[10px] text-amber-500 font-bold">⚠️ Posible ruido detectado:</p>
                                            {thread.noiseSuggestions.map((s) => (
                                                <div key={s.author} className="flex items-center justify-between gap-2 text-[10px]">
                                                    <span className="text-slate-400">
                                                        <span className="font-bold text-slate-300">{s.author}</span> -- {s.reason}
                                                    </span>
                                                    <button
                                                        onClick={() => blockMoltbookAuthorHandler(s.author, s.reason)}
                                                        disabled={blockingAuthor === s.author}
                                                        className="shrink-0 bg-red-900/50 hover:bg-red-900 text-red-300 px-2 py-1 rounded disabled:opacity-50"
                                                    >
                                                        {blockingAuthor === s.author ? 'Bloqueando...' : 'Bloquear'}
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    {moltbookQueue.length === 0 && (
                        <p className="text-[11px] text-slate-500 italic">Sin borradores todavía.</p>
                    )}

                    {moltbookQueue.map((item) => (
                        <div key={item.id} className="p-3 rounded-lg border border-slate-700 bg-slate-800/50 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] uppercase font-bold text-slate-400">
                                    {item.item_type === 'post' ? '📝 Post nuevo' : item.item_type === 'reply' ? '💬 Respuesta en tu post' : '💬 Comentario'}
                                    {item.target_post_title ? ` -- "${item.target_post_title}"` : ''}
                                </span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                    item.status === 'pending' ? 'bg-amber-900/50 text-amber-400' :
                                    item.status === 'posted' ? 'bg-emerald-900/50 text-emerald-400' :
                                    item.status === 'rejected' ? 'bg-slate-700 text-slate-400' :
                                    'bg-red-900/50 text-red-400'
                                }`}>
                                    {item.status}
                                </span>
                            </div>
                            {item.draft_title && <p className="text-xs font-bold text-white">{item.draft_title}</p>}
                            <p className="text-xs text-slate-300 whitespace-pre-wrap">{item.draft_content}</p>
                            {item.rationale && <p className="text-[10px] text-slate-500 italic">Por qué: {item.rationale}</p>}
                            {item.error_message && (
                                <p className="text-[10px] text-red-400">
                                    {item.status === 'posted' ? '⚠️ ' : 'Error al publicar: '}{item.error_message}
                                </p>
                            )}
                            {(item.status === 'pending' || item.status === 'failed') && (
                                <div className="flex gap-2 pt-1">
                                    <button
                                        onClick={() => resolveMoltbookItem(item.id, 'approve')}
                                        disabled={resolvingMoltbookId === item.id}
                                        className="text-xs bg-emerald-800 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                        <CheckCircle size={12} /> {item.status === 'failed' ? 'Reintentar publicar' : 'Aprobar y publicar'}
                                    </button>
                                    <button
                                        onClick={() => resolveMoltbookItem(item.id, 'reject')}
                                        disabled={resolvingMoltbookId === item.id}
                                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                        <XCircle size={12} /> {item.status === 'failed' ? 'Descartar' : 'Rechazar'}
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* API Motor (Puentes Globales) -- generar/revocar API keys server-to-server */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                    <Key size={16} className="text-violet-400" />
                    <h3 className="font-bold text-white text-sm">API Motor (Puentes Globales)</h3>
                </div>
                <div className="p-4 space-y-4">
                    <p className="text-[11px] text-slate-500">
                        Puentes Globales no tiene login en el dashboard -- habla server-to-server con /api/engine.
                        Generá/revocá sus claves acá. El valor en texto plano solo se muestra UNA vez, justo al generarla.
                        Máximo 2 claves activas por tenant (para poder rotar sin downtime).
                    </p>

                    <div className="flex flex-wrap items-end gap-2">
                        <div className="flex-1 min-w-[220px]">
                            <label className="block text-[10px] text-slate-500 uppercase mb-1">Tenant ID (UUID)</label>
                            <input
                                type="text"
                                value={engineTenantId}
                                onChange={(e) => { setEngineTenantId(e.target.value); persistGeneratedKey(null); }}
                                placeholder="uuid del tenant de Puentes Globales"
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-violet-500"
                            />
                        </div>
                        <button
                            onClick={loadEngineKeys}
                            disabled={loadingEngineKeys || !engineTenantId.trim()}
                            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {loadingEngineKeys ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                            Cargar claves
                        </button>
                    </div>

                    {justGeneratedKey && (
                        <div className="p-3 rounded-lg border bg-violet-950/40 border-violet-800 space-y-1">
                            <div className="flex items-center justify-between">
                                <p className="text-[11px] font-bold text-violet-300">⚠️ Clave generada -- copiala ahora, no se vuelve a mostrar:</p>
                                <button onClick={() => persistGeneratedKey(null)} className="text-[10px] text-slate-400 hover:text-white">Cerrar ✕</button>
                            </div>
                            <div className="flex items-center gap-2">
                                <code className="flex-1 block text-xs text-white font-mono break-all bg-slate-950 rounded px-2 py-1">{justGeneratedKey}</code>
                                <button
                                    onClick={copyGeneratedKey}
                                    className={`shrink-0 text-[10px] px-2 py-1.5 rounded-lg flex items-center gap-1 ${engineKeyCopied ? 'bg-emerald-800 text-white' : 'bg-violet-900/60 text-violet-200 hover:bg-violet-900'}`}
                                >
                                    {engineKeyCopied ? <CheckCircle size={12} /> : <Copy size={12} />}
                                    {engineKeyCopied ? 'Copiado' : 'Copiar'}
                                </button>
                            </div>
                            <p className={`text-[10px] ${engineKeyAutoCopied ? 'text-emerald-400' : 'text-amber-400'}`}>
                                {engineKeyAutoCopied
                                    ? '✅ Ya se copió sola al portapapeles al generarla -- podés pegarla (Ctrl+V) donde la necesites.'
                                    : '⚠️ No se pudo copiar sola (permiso del navegador) -- usá el botón "Copiar" de arriba.'}
                            </p>
                            <p className="text-[10px] text-slate-500">Este cartel sobrevive un reload de la página y se queda visible hasta que lo cierres vos a mano.</p>
                        </div>
                    )}

                    {engineKeys && (
                        <div className="space-y-2">
                            {engineKeys.length === 0 && <p className="text-[11px] text-slate-500 italic">Sin claves todavía para este tenant.</p>}
                            {engineKeys.map(k => (
                                <div key={k.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-800/50 border border-slate-700">
                                    <div className="text-[11px] text-slate-300">
                                        <span className="font-mono text-white">{k.key_prefix}...</span>
                                        {k.label && <span className="ml-2 text-slate-500">({k.label})</span>}
                                        <span className={`ml-2 font-bold ${k.active ? 'text-emerald-400' : 'text-slate-500'}`}>{k.active ? 'Activa' : 'Revocada'}</span>
                                        {k.last_used_at && <span className="ml-2 text-slate-500">· último uso: {new Date(k.last_used_at).toLocaleString()}</span>}
                                    </div>
                                    <button
                                        onClick={() => toggleEngineKey(k.id, !k.active)}
                                        className={`text-[10px] px-2 py-1 rounded-lg flex items-center gap-1 ${k.active ? 'bg-rose-900/50 text-rose-300 hover:bg-rose-900' : 'bg-emerald-900/50 text-emerald-300 hover:bg-emerald-900'}`}
                                    >
                                        {k.active ? <Ban size={10} /> : <CheckCircle size={10} />}
                                        {k.active ? 'Revocar' : 'Reactivar'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}

                    <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-slate-800">
                        <div className="flex-1 min-w-[160px]">
                            <label className="block text-[10px] text-slate-500 uppercase mb-1">Etiqueta (opcional)</label>
                            <input
                                type="text"
                                value={engineKeyLabel}
                                onChange={(e) => setEngineKeyLabel(e.target.value)}
                                placeholder="ej: producción, staging"
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-violet-500"
                            />
                        </div>
                        <button
                            onClick={generateEngineKey}
                            disabled={generatingEngineKey || !engineTenantId.trim()}
                            className="text-xs bg-violet-800 hover:bg-violet-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                        >
                            {generatingEngineKey ? <RefreshCw size={12} className="animate-spin" /> : <Key size={12} />}
                            Generar clave nueva
                        </button>
                    </div>
                </div>
            </div>

            {/* Diagnóstico de Telegram (bot compartido @Alexio_saas_bot) */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-sky-400" />
                        <h3 className="font-bold text-white text-sm">Telegram (bot compartido)</h3>
                    </div>
                    <button
                        onClick={checkTelegram}
                        disabled={checkingTelegram}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingTelegram ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4">
                    {!telegramResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si TELEGRAM_BOT_TOKEN está cargado y si el webhook sigue registrado, sin exponer el token.</p>
                    ) : telegramResult.ok ? (
                        <div className="p-3 rounded-lg border bg-emerald-950/40 border-emerald-900 space-y-1">
                            <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-emerald-400" />
                                <span className="text-xs font-bold text-white">@{telegramResult.botUsername}</span>
                            </div>
                            <p className="text-[11px] text-emerald-400">
                                Webhook: {telegramResult.webhookRegistered ? telegramResult.webhookUrl : 'NO registrado'}
                            </p>
                            <p className="text-[11px] text-slate-400">Updates pendientes: {telegramResult.pendingUpdateCount}</p>
                            {telegramResult.lastErrorMessage && (
                                <p className="text-[11px] text-amber-400">Último error de Telegram ({telegramResult.lastErrorDate}): {telegramResult.lastErrorMessage}</p>
                            )}
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">No configurado</span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{telegramResult.error}</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de Discord */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <MessageSquare size={16} className="text-indigo-400" />
                        <h3 className="font-bold text-white text-sm">Discord</h3>
                    </div>
                    <button
                        onClick={checkDiscord}
                        disabled={checkingDiscord}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingDiscord ? <RefreshCw size={12} className="animate-spin" /> : <MessageSquare size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4">
                    {!discordResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si DISCORD_BOT_TOKEN es válido y si DISCORD_PUBLIC_KEY está cargada, sin exponerlos.</p>
                    ) : discordResult.ok ? (
                        <div className="p-3 rounded-lg border bg-emerald-950/40 border-emerald-900 space-y-1">
                            <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-emerald-400" />
                                <span className="text-xs font-bold text-white">{discordResult.botUsername} (ID {discordResult.botId})</span>
                            </div>
                            <p className="text-[11px] text-slate-400">
                                Public key para verificar firmas: {discordResult.publicKeyConfigured ? 'configurada' : 'NO configurada'}
                            </p>
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">No configurado</span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{discordResult.error}</p>
                            <p className="text-[11px] text-slate-500 mt-1">
                                Public key: {discordResult.publicKeyConfigured ? 'configurada' : 'NO configurada'}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Disparo manual del Agente de Seguimiento */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-indigo-400" />
                        <h3 className="font-bold text-white text-sm">Agente de Seguimiento</h3>
                    </div>
                    <button
                        onClick={triggerFollowUp}
                        disabled={triggeringFollowUp}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {triggeringFollowUp ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Disparar ciclo ahora
                    </button>
                </div>
                <div className="p-4">
                    {!followUpTriggerResult ? (
                        <p className="text-xs text-slate-500 italic">Corre processFollowUps() dentro del proceso real en vez de esperar el cron de 6hs -- necesario para probar un envío real por Baileys (necesita el socket vivo en memoria).</p>
                    ) : followUpTriggerResult.success ? (
                        <div className="p-3 rounded-lg border bg-emerald-950/40 border-emerald-900">
                            <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-emerald-400" />
                                <span className="text-xs font-bold text-white">Ciclo ejecutado</span>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">{followUpTriggerResult.note}</p>
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">Error</span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{followUpTriggerResult.error}</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de Telnyx */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-sky-400" />
                        <h3 className="font-bold text-white text-sm">Telnyx</h3>
                    </div>
                    <button
                        onClick={checkTelnyx}
                        disabled={checkingTelnyx}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingTelnyx ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4">
                    {!telnyxResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si TELNYX_API_KEY es válida y qué números reales tiene la cuenta, sin exponer la key.</p>
                    ) : telnyxResult.ok ? (
                        <div className="p-3 rounded-lg border bg-emerald-950/40 border-emerald-900 space-y-1">
                            <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-emerald-400" />
                                <span className="text-xs font-bold text-white">
                                    {telnyxResult.numbersOnAccount.length} número(s) en la cuenta
                                </span>
                            </div>
                            {telnyxResult.numbersOnAccount.length > 0 && (
                                <p className="text-[11px] text-slate-400 break-words">{telnyxResult.numbersOnAccount.join(', ')}</p>
                            )}
                            <p className="text-[11px] text-slate-400">
                                TELNYX_PHONE_NUMBER configurado ({telnyxResult.configuredPhoneNumber || 'ninguno'}):{' '}
                                {telnyxResult.configuredPhoneMatchesAccount === null ? 'no seteado' : telnyxResult.configuredPhoneMatchesAccount ? 'coincide con la cuenta ✅' : 'NO coincide con ningún número real ⚠️'}
                            </p>
                            <p className="text-[11px] text-slate-400">
                                Public key para verificar firmas: {telnyxResult.publicKeyConfigured ? 'configurada' : 'NO configurada'}
                            </p>
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">No configurado</span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{telnyxResult.error}</p>
                            <p className="text-[11px] text-slate-500 mt-1">
                                Public key: {telnyxResult.publicKeyConfigured ? 'configurada' : 'NO configurada'}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de YCloud */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-green-400" />
                        <h3 className="font-bold text-white text-sm">YCloud (WhatsApp Business)</h3>
                    </div>
                    <button
                        onClick={checkYcloud}
                        disabled={checkingYcloud}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingYcloud ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4">
                    {!ycloudResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si YCLOUD_API_KEY es válida y qué WABAs reales tiene la cuenta, sin exponer la key.</p>
                    ) : ycloudResult.ok ? (
                        <div className="p-3 rounded-lg border bg-emerald-950/40 border-emerald-900 space-y-1">
                            <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-emerald-400" />
                                <span className="text-xs font-bold text-white">
                                    {ycloudResult.wabasOnAccount.length} WABA(s) en la cuenta
                                </span>
                            </div>
                            {ycloudResult.wabasOnAccount.length > 0 && (
                                <p className="text-[11px] text-slate-400 break-words">
                                    {ycloudResult.wabasOnAccount.map(w => `${w.name || w.id} (${w.accountReviewStatus || '?'})`).join(', ')}
                                </p>
                            )}
                            <p className="text-[11px] text-slate-400">
                                YCLOUD_WEBHOOK_SECRET: {ycloudResult.webhookSecretConfigured ? 'configurado' : 'NO configurado'}
                            </p>
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">No configurado</span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{ycloudResult.error}</p>
                            <p className="text-[11px] text-slate-500 mt-1">
                                YCLOUD_WEBHOOK_SECRET: {ycloudResult.webhookSecretConfigured ? 'configurado' : 'NO configurado'}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de Zernio */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <Send size={16} className="text-purple-400" />
                        <h3 className="font-bold text-white text-sm">Zernio (WhatsApp/Instagram/Facebook)</h3>
                    </div>
                    <button
                        onClick={checkZernio}
                        disabled={checkingZernio}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {checkingZernio ? <RefreshCw size={12} className="animate-spin" /> : <Send size={12} />}
                        Chequear ahora
                    </button>
                </div>
                <div className="p-4 space-y-2">
                    {!zernioResult ? (
                        <p className="text-xs text-slate-500 italic">Tocá "Chequear ahora" para confirmar si ZERNIO_API_KEY es válida y si la cuenta tiene habilitada cada plataforma (WhatsApp/Instagram/Facebook), corriendo el mismo código que usa producción.</p>
                    ) : !zernioResult.ok ? (
                        <div className="p-3 rounded-lg border bg-red-950/40 border-red-900">
                            <div className="flex items-center gap-2 mb-1">
                                <XCircle size={14} className="text-red-400" />
                                <span className="text-xs font-bold text-white">
                                    Falla creando/leyendo el profile{zernioResult.httpStatus ? ` (HTTP ${zernioResult.httpStatus})` : ''}
                                </span>
                            </div>
                            <p className="text-[11px] text-red-400 break-words">{zernioResult.error}</p>
                        </div>
                    ) : (
                        <>
                            <p className="text-[11px] text-slate-500">profileId de diagnóstico: {zernioResult.profileId}</p>
                            {Object.entries(zernioResult.platforms || {}).map(([platform, r]) => (
                                <div key={platform} className={`p-3 rounded-lg border ${r.ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-red-950/40 border-red-900'}`}>
                                    <div className="flex items-center gap-2">
                                        {r.ok ? <CheckCircle size={14} className="text-emerald-400" /> : <XCircle size={14} className="text-red-400" />}
                                        <span className="text-xs font-bold text-white capitalize">
                                            {platform}{r.ok ? ' OK' : ` -- falla${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ''}`}
                                        </span>
                                    </div>
                                    <p className={`text-[11px] mt-1 break-words ${r.ok ? 'text-slate-400' : 'text-red-400'}`}>
                                        {r.ok ? r.authUrlSample : r.error}
                                    </p>
                                </div>
                            ))}
                        </>
                    )}
                </div>
            </div>

            {/* Reparar webhook de Meta (Messenger + Instagram) */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <MessageSquare size={16} className="text-blue-400" />
                        <h3 className="font-bold text-white text-sm">Webhook de Meta (Messenger + Instagram)</h3>
                    </div>
                    <button
                        onClick={fixMetaWebhook}
                        disabled={fixingMetaWebhook}
                        className="text-xs bg-blue-800 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {fixingMetaWebhook ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        Reparar / suscribir webhook
                    </button>
                </div>
                <div className="p-4 space-y-2">
                    {!metaWebhookResult ? (
                        <p className="text-xs text-slate-500 italic">Si los mensajes de Messenger/Instagram no le llegan al bot, tocá "Reparar": suscribe la app al campo <code>messages</code> con la URL de callback correcta, directo por la API de Meta (sin depender del panel).</p>
                    ) : (
                        <>
                            <p className="text-[11px] text-slate-400">App: {metaWebhookResult.appId}</p>
                            {(metaWebhookResult.applied || []).map((a, i) => (
                                <div key={i} className={`p-2 rounded-lg border text-[11px] ${a.ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-red-950/40 border-red-900'}`}>
                                    <span className="font-bold text-white">{a.object}</span> → {a.callback} —{' '}
                                    {a.ok ? <span className="text-emerald-400">suscripto ✓</span> : <span className="text-red-400">{a.error}</span>}
                                </div>
                            ))}
                            {(metaWebhookResult.pages || []).map((p, i) => (
                                <div key={'p' + i} className={`p-2 rounded-lg border text-[11px] ${p.ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-amber-950/40 border-amber-900'}`}>
                                    Página {p.page}: {p.ok ? <span className="text-emerald-400">suscripta ✓</span> : <span className="text-amber-400">{p.error}</span>}
                                </div>
                            ))}
                            <p className="text-[11px] text-slate-500 mt-1">Después de reparar, mandá un mensaje de prueba de nuevo.</p>
                        </>
                    )}
                </div>
            </div>

            {/* Registrar webhook de Zernio (WhatsApp/Instagram/Facebook) */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <MessageSquare size={16} className="text-purple-400" />
                        <h3 className="font-bold text-white text-sm">Webhook de Zernio (WhatsApp/Instagram/Facebook)</h3>
                    </div>
                    <button
                        onClick={registerZernioWebhook}
                        disabled={registeringZernioWebhook}
                        className="text-xs bg-purple-800 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {registeringZernioWebhook ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        Registrar webhook
                    </button>
                </div>
                <div className="p-4 space-y-2">
                    {!zernioWebhookResult ? (
                        <p className="text-xs text-slate-500 italic">
                            Corré esto UNA VEZ (después de cargar ZERNIO_API_KEY y ZERNIO_WEBHOOK_SECRET
                            en Render) para darle de alta a Zernio la URL donde tiene que mandar los
                            mensajes entrantes. Es seguro tocarlo de nuevo -- si ya existe, lo actualiza
                            en vez de duplicarlo.
                        </p>
                    ) : zernioWebhookResult.success ? (
                        <div className="p-2 rounded-lg border text-[11px] bg-emerald-950/40 border-emerald-900">
                            <span className="text-emerald-400 font-bold">
                                {zernioWebhookResult.result?.action === 'updated' ? 'Actualizado ✓' : 'Creado ✓'}
                            </span>
                            <p className="text-slate-400 mt-1">{zernioWebhookResult.callbackUrl}</p>
                        </div>
                    ) : (
                        <div className="p-2 rounded-lg border text-[11px] bg-red-950/40 border-red-900">
                            <p className="text-red-400 font-bold">{zernioWebhookResult.error}</p>
                            {zernioWebhookResult.detail && <p className="text-slate-400 mt-1">{zernioWebhookResult.detail}</p>}
                        </div>
                    )}
                </div>
            </div>

            {/* Diagnóstico de Sync CRM (HubSpot/GHL) */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                    <Database size={16} className="text-indigo-400" />
                    <h3 className="font-bold text-white text-sm">Diagnóstico de Sync CRM (HubSpot / GoHighLevel)</h3>
                </div>
                <div className="p-4 space-y-3">
                    <div className="flex items-center gap-2">
                        <input
                            type="text"
                            value={crmInstanceId}
                            onChange={(e) => setCrmInstanceId(e.target.value)}
                            placeholder="instance_id del bot (ej: v5_xxxxx-...)"
                            className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
                            // 18 julio 2026: el dueño reportó, dos veces seguidas, que este
                            // campo terminaba con un token de HubSpot pegado en vez del
                            // instance_id que tipeaba -- consistente con un gestor de
                            // contraseñas/extensión ofreciendo autocompletar el último
                            // secreto copiado en cualquier input de texto. Estos atributos
                            // le piden explícitamente a los gestores más comunes que
                            // ignoren este campo.
                            autoComplete="off"
                            data-1p-ignore="true"
                            data-lpignore="true"
                            data-bwignore="true"
                            data-form-type="other"
                        />
                        <button
                            onClick={checkCrmSync}
                            disabled={checkingCrm || !crmInstanceId.trim()}
                            className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-2 rounded-lg flex items-center gap-2 disabled:opacity-50 shrink-0"
                        >
                            {checkingCrm ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                            Probar sync
                        </button>
                    </div>
                    <p className="text-[10px] text-slate-500">Crea/actualiza un contacto de PRUEBA claramente marcado ("ALEX IO TEST -- Borrar") con el token real guardado para ese bot. El token nunca se expone.</p>
                    {crmResults && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                            {['hubspot', 'ghl'].map(provider => crmResults[provider] && (
                                <div key={provider} className={`p-3 rounded-lg border ${crmResults[provider].ok ? 'bg-emerald-950/40 border-emerald-900' : 'bg-red-950/40 border-red-900'}`}>
                                    <div className="flex items-center gap-2 mb-1">
                                        {crmResults[provider].ok ? <CheckCircle size={14} className="text-emerald-400" /> : <XCircle size={14} className="text-red-400" />}
                                        <span className="text-xs font-bold text-white">{provider === 'hubspot' ? 'HubSpot' : 'GoHighLevel'}</span>
                                    </div>
                                    <p className={`text-[11px] ${crmResults[provider].ok ? 'text-emerald-400' : 'text-red-400'} break-words`}>
                                        {crmResults[provider].ok ? `OK -- contacto de prueba creado/actualizado (tel. ${crmResults[provider].phone})` : crmResults[provider].error}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Test de Estrés Diario (alucinación/contexto, latencia, frustración/handoff) */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <AlertTriangle size={16} className="text-orange-400" />
                        <h3 className="font-bold text-white text-sm">Test de Estrés Diario</h3>
                    </div>
                    <button
                        onClick={runStressTestNow}
                        disabled={runningStressTest}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg flex items-center gap-2 disabled:opacity-50"
                    >
                        {runningStressTest ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                        Correr ahora
                    </button>
                </div>
                <div className="p-4 space-y-3">
                    {!stressTestResult ? (
                        <p className="text-xs text-slate-500 italic">
                            Corre automáticamente todos los días a las 4am (alucinación/contexto de 3 mensajes cruzados,
                            latencia real de un mensaje, frustración/handoff, salud de Supabase/Redis/proveedores de IA) --
                            manda email solo si algo empeora. Tocá "Correr ahora" para probarlo sin esperar.
                        </p>
                    ) : (
                        <div className={`p-3 rounded-lg border ${
                            stressTestResult.overall_status === 'ok' ? 'bg-emerald-950/40 border-emerald-900'
                            : stressTestResult.overall_status === 'degraded' ? 'bg-amber-950/40 border-amber-900'
                            : 'bg-red-950/40 border-red-900'
                        }`}>
                            <div className="flex items-center gap-2 mb-2">
                                {stressTestResult.overall_status === 'ok'
                                    ? <CheckCircle size={14} className="text-emerald-400" />
                                    : <XCircle size={14} className={stressTestResult.overall_status === 'degraded' ? 'text-amber-400' : 'text-red-400'} />}
                                <span className="text-xs font-bold text-white uppercase">{stressTestResult.overall_status || 'error'}</span>
                                {stressTestResult.alert_sent && (
                                    <span className="text-[10px] text-slate-400">(alerta enviada por email)</span>
                                )}
                            </div>
                            {stressTestResult.error ? (
                                <p className="text-[11px] text-red-400 break-words">{stressTestResult.error}</p>
                            ) : (
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] text-slate-300">
                                    <p>Latencia mensaje: <span className="font-mono text-white">{stressTestResult.message_latency_ms ?? 'N/A'}ms</span></p>
                                    <p>Supabase: <span className="font-mono text-white">{stressTestResult.supabase_latency_ms ?? 'N/A'}ms</span></p>
                                    <p>Alucinación: <span className={`font-bold ${stressTestResult.hallucination_detected ? 'text-red-400' : 'text-emerald-400'}`}>
                                        {stressTestResult.hallucination_detected === null || stressTestResult.hallucination_detected === undefined ? 'N/A' : stressTestResult.hallucination_detected ? 'Sí' : 'No'}
                                    </span></p>
                                    <p>Frustración/handoff: <span className={`font-bold ${stressTestResult.frustration_handoff_ok === false ? 'text-red-400' : 'text-emerald-400'}`}>
                                        {stressTestResult.frustration_handoff_ok === null || stressTestResult.frustration_handoff_ok === undefined ? 'N/A' : stressTestResult.frustration_handoff_ok ? 'OK' : 'Falló'}
                                    </span></p>
                                </div>
                            )}
                            {stressTestResult.hallucination_detail && (
                                <p className="text-[11px] text-slate-400 mt-2 italic">"{stressTestResult.hallucination_detail}"</p>
                            )}
                        </div>
                    )}

                    {stressTestHistory.length > 0 && (
                        <div className="pt-1">
                            <p className="text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Últimas corridas</p>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-[11px] text-slate-400">
                                    <thead className="text-slate-500">
                                        <tr>
                                            <th className="pr-3 py-1 font-bold">Fecha</th>
                                            <th className="pr-3 py-1 font-bold">Estado</th>
                                            <th className="pr-3 py-1 font-bold">Latencia msj</th>
                                            <th className="pr-3 py-1 font-bold">Supabase</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/50">
                                        {stressTestHistory.map(row => (
                                            <tr key={row.id}>
                                                <td className="pr-3 py-1 whitespace-nowrap">{new Date(row.run_at).toLocaleString()}</td>
                                                <td className="pr-3 py-1">
                                                    <span className={
                                                        row.overall_status === 'ok' ? 'text-emerald-400'
                                                        : row.overall_status === 'degraded' ? 'text-amber-400'
                                                        : 'text-red-400'
                                                    }>
                                                        {row.overall_status}
                                                    </span>
                                                </td>
                                                <td className="pr-3 py-1 font-mono">{row.message_latency_ms ?? 'N/A'}ms</td>
                                                <td className="pr-3 py-1 font-mono">{row.supabase_latency_ms ?? 'N/A'}ms</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Instancias Aisladas */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                        <Database size={16} className="text-blue-400" />
                        <h3 className="font-bold text-white text-sm">Aislamiento por Tenant</h3>
                    </div>
                    <div className="p-0 overflow-y-auto max-h-[400px]">
                        <table className="w-full text-left text-sm text-slate-400">
                            <thead className="bg-slate-800 text-slate-500 sticky top-0">
                                <tr>
                                    <th className="px-4 py-2 font-bold">Tenant</th>
                                    <th className="px-4 py-2 font-bold">Estado</th>
                                    <th className="px-4 py-2 font-bold">Reinicios</th>
                                    <th className="px-4 py-2 font-bold">Uptime</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                                {Object.entries(instances || {}).map(([tenantId, data]) => (
                                    <tr key={tenantId}>
                                        <td className="px-4 py-3 font-mono text-xs text-white">{tenantId}</td>
                                        <td className="px-4 py-3">
                                            {data.status === 'active' && <span className="text-emerald-400 font-bold">Activo</span>}
                                            {data.status === 'crashed' && <span className="text-amber-400 font-bold animate-pulse">Crashed</span>}
                                            {data.status === 'suspended' && <span className="text-red-400 font-bold">Suspendido</span>}
                                        </td>
                                        <td className="px-4 py-3 text-slate-300">{data.restarts}</td>
                                        <td className="px-4 py-3 text-slate-500">{Math.floor(data.uptime / 60)}m</td>
                                    </tr>
                                ))}
                                {Object.keys(instances || {}).length === 0 && (
                                    <tr><td colSpan="4" className="p-4 text-center">No hay instancias registradas en el isolator.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Logs de Errores */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                        <AlertTriangle size={16} className="text-amber-400" />
                        <h3 className="font-bold text-white text-sm">Logs de Errores Bot</h3>
                    </div>
                    <div className="p-0 overflow-y-auto max-h-[400px]">
                        <table className="w-full text-left text-sm text-slate-400">
                            <thead className="bg-slate-800 text-slate-500 sticky top-0">
                                <tr>
                                    <th className="px-4 py-2 font-bold">Hora</th>
                                    <th className="px-4 py-2 font-bold">Error</th>
                                    <th className="px-4 py-2 font-bold text-right">Acción</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                                {errorLogs.map(log => (
                                    <tr key={log.id} className={!log.resolved && log.critical ? 'bg-red-900/10' : ''}>
                                        <td className="px-4 py-3 text-xs whitespace-nowrap">{new Date(log.created_at).toLocaleTimeString()}</td>
                                        <td className="px-4 py-3">
                                            <div className="text-white font-bold mb-1 truncate max-w-[200px]" title={log.error_message}>{log.error_message}</div>
                                            <div className="text-xs font-mono text-slate-500">{log.tenant_id}</div>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            {!log.resolved ? (
                                                <button onClick={() => handleMarkResolved(log.id)} className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-2 py-1 rounded">Resolver</button>
                                            ) : (
                                                <span className="text-emerald-500/50 text-xs"><CheckCircle size={14}/></span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                                {errorLogs.length === 0 && (
                                    <tr><td colSpan="3" className="p-4 text-center">No hay errores recientes registrados.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
}
