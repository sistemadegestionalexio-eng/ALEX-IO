import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Search, Globe, Instagram, RefreshCw, Download, CheckCircle, XCircle, Loader2, AlertTriangle } from 'lucide-react';
import api from '../../api';

// 22 octubre 2026: panel interno de prospección propia del dueño
// (Sandalphon, herramienta externa de scraping -- ver
// server/services/sandalphonService.js). SOLO SuperAdmin, sin
// plan-gating ni créditos -- no es el Buscador de Leads de tenants.
// Dos capacidades a propósito separadas (pedido explícito del dueño):
// "Prospección" (leads reales con contacto) e "Inteligencia de
// contenido" (análisis de Instagram, no da leads contactables).

type TabKey = 'prospeccion' | 'contenido';

// 23 oct 2026 -- persistencia de la búsqueda en curso: sin esto, un
// hard refresh (Ctrl+Shift+R, necesario varias veces en esta misma
// sesión para ver código nuevo) o simplemente cerrar la pestaña
// "perdía" la búsqueda -- el trabajo seguía corriendo en el servidor
// (eso ya lo arreglamos, no depende del navegador), pero el panel ya
// no sabía a qué job estaba mirando. Con esto, al volver a abrir el
// panel retoma el polling solo si había algo en curso.
const GOOGLE_SEARCH_STORAGE_KEY = 'sandalphon_active_google_search';
const GOOGLE_SEARCH_MAX_AGE_MS = 55 * 60 * 1000; // Sandalphon guarda resultados ~60 min

type GoogleSearchProgress = { stage: 'handoff' | 'job'; id: string; saveHtml: boolean; startedAt: number };

function saveGoogleProgress(p: GoogleSearchProgress | null) {
    try {
        if (p) localStorage.setItem(GOOGLE_SEARCH_STORAGE_KEY, JSON.stringify(p));
        else localStorage.removeItem(GOOGLE_SEARCH_STORAGE_KEY);
    } catch { /* localStorage puede fallar (modo privado, etc.) -- no es crítico acá */ }
}

// 22 oct 2026: sin acceso a los logs de Render desde acá -- este helper
// convierte el error real (venga del backend o de una falla de red/CORS
// que nunca llega a nuestro backend) en un diagnóstico visible en el
// panel mismo, en vez de un texto genérico que no dice nada.
// 23 oct 2026 -- análisis automático del HTML real guardado en modo
// diagnóstico. En vez de pedirle al dueño que abra una pestaña blob:
// aparte y busque a mano con Ctrl+F (el blob: URL solo existe en SU
// navegador, nadie más puede abrirlo -- ni este asistente desde otro
// proceso), esto corre los mismos 3 chequeos del lado del cliente y
// muestra el resultado como texto plano, copiable/mandable directo.
// 23 oct 2026, segunda vuelta: el primer chequeo (blockSignal booleano)
// dio un falso positivo real -- matcheaba la palabra suelta "captcha",
// que puede aparecer en un script normal de Google (reCAPTCHA invisible
// de prevención de abuso, presente en muchas páginas de Google sin que
// signifique que ESTA request fue bloqueada) sin que la página sea
// realmente un bloqueo. Se separa en señales "fuertes" (frases
// completas que solo aparecen en una página de bloqueo real, mismo
// criterio que detectBlock() del propio Sandalphon) de una señal
// "débil" (mención suelta de captcha, informativa, no concluyente). Se
// suma además un chequeo estructural: si aparecen los contenedores
// reales de resultados de Google (id="search"/id="rso") o el patrón
// clásico de link /url?q=, es evidencia de que SÍ llegó una SERP real
// -- si además organicResults sigue en 0, apunta al parser desactualizado
// más que a un bloqueo (hipótesis de Manus/ChatGPT en la interconsulta).
function analyzeHtmlSample(html: string, queryHint?: string) {
    const lower = html.toLowerCase();
    const strongPatterns: [RegExp, string][] = [
        [/unusual traffic from your computer network/i, 'frase de tráfico inusual'],
        [/\/sorry\/(index|sorry)?/i, 'redirección a google.com/sorry'],
        [/are you a robot/i, '"are you a robot"'],
        [/verify (that )?you are (a )?human/i, '"verify you are human"'],
        [/id=["']captcha-form["']/i, 'formulario de captcha de Google'],
    ];
    const strongMatch = strongPatterns.find(([re]) => re.test(lower))?.[1] || null;
    const weakCaptchaMention = !strongMatch && /captcha/i.test(lower);
    const emptySignal = /did not match any documents|no results found for|no se han encontrado resultados/i.test(lower);
    const hasSearchContainer = /id=["'](search|rso)["']/i.test(html);
    const urlQLinkCount = (html.match(/\/url\?q=/gi) || []).length;
    const topicWord = (queryHint || '').split(/\s+/).find(w => w.length > 3) || '';
    const topicHits = topicWord ? (lower.match(new RegExp(topicWord.toLowerCase(), 'g')) || []).length : 0;
    return { strongMatch, weakCaptchaMention, emptySignal, hasSearchContainer, urlQLinkCount, topicHits, topicWord };
}

function describeError(e: any, fallback: string): string {
    const parts = [
        e?.response?.status ? `HTTP ${e.response.status}` : null,
        e?.response?.data?.error,
        !e?.response && e?.code ? e.code : null,
        !e?.response ? e?.message : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' -- ') : `${fallback} (sin respuesta del servidor -- revisar consola del navegador)`;
}

function downloadCsv(filename: string, rows: Record<string, any>[]) {
    if (!rows || rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    const escape = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [headers.join(','), ...rows.map(r => headers.map(h => escape(r[h])).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

export default function SandalphonPanel() {
    const [tab, setTab] = useState<TabKey>('prospeccion');

    // ── Prospección: Google ──
    const [queries, setQueries] = useState('');
    const [countryCode, setCountryCode] = useState('');
    const [googleResults, setGoogleResults] = useState<any[] | null>(null);
    const [googleError, setGoogleError] = useState('');
    const [googleLoading, setGoogleLoading] = useState(false);
    // 23 oct 2026 -- modo diagnóstico (interconsulta): guarda el HTML real
    // que devolvió Google por cada página, para distinguir bloqueo no
    // detectado / parser desactualizado / resultado genuinamente vacío.
    const [googleSaveHtml, setGoogleSaveHtml] = useState(false);
    const [googleRawItems, setGoogleRawItems] = useState<any[] | null>(null);
    const googlePollRef = useRef<any>(null);

    // ── Prospección: Crawl con extracción de contactos ──
    const [crawlUrls, setCrawlUrls] = useState('');
    const [crawlJobId, setCrawlJobId] = useState<string | null>(null);
    const [crawlStatus, setCrawlStatus] = useState<any>(null);
    const [crawlResults, setCrawlResults] = useState<any[] | null>(null);
    const [crawlError, setCrawlError] = useState('');
    const [crawlStarting, setCrawlStarting] = useState(false);
    const crawlPollRef = useRef<any>(null);

    // ── Inteligencia de contenido: Instagram ──
    const [igDiscoverQuery, setIgDiscoverQuery] = useState('');
    const [igUsernames, setIgUsernames] = useState('');
    const [igBrief, setIgBrief] = useState('');
    const [igJobId, setIgJobId] = useState<string | null>(null);
    const [igStatus, setIgStatus] = useState<any>(null);
    const [igResults, setIgResults] = useState<any | null>(null);
    const [igError, setIgError] = useState('');
    const [igStarting, setIgStarting] = useState(false);
    const igPollRef = useRef<any>(null);

    const stopPoll = (ref: React.MutableRefObject<any>) => {
        if (ref.current) { clearInterval(ref.current); ref.current = null; }
    };

    const pollJob = useCallback((jobId: string, ref: React.MutableRefObject<any>, onUpdate: (s: any) => void, onDone: () => void) => {
        stopPoll(ref);
        ref.current = setInterval(async () => {
            try {
                const { data } = await api.get(`/api/admin/sandalphon/jobs/${jobId}`);
                const status = data.data;
                onUpdate(status);
                if (status?.status === 'succeeded' || status?.status === 'failed' || status?.status === 'completed') {
                    stopPoll(ref);
                    onDone();
                }
            } catch (e) {
                stopPoll(ref);
            }
        }, 4000);
    }, []);

    // 23 oct 2026: antes esto esperaba UNA sola conexión HTTP abierta
    // hasta que Sandalphon terminara -- el navegador la corta sola a los
    // 20-45s (VITE_API_TIMEOUT_MS), pero Sandalphon (arranque en frío +
    // varias búsquedas reales) puede tardar más que eso. /google SÍ
    // acepta "async" (confirmado contra el código fuente real de
    // Sandalphon) -- mismo patrón que /crawl: el POST responde al
    // instante con un id real de Sandalphon, pollJob (ya existente acá
    // abajo) lo consulta igual que para rastreo/Instagram.
    // 23 oct 2026, segunda vuelta: ahora son DOS fases -- (1) pollear
    // /search-status/:handoffId hasta que nuestro backend confirme que
    // Sandalphon aceptó el job y nos dé SU id real (esta llamada inicial
    // a Sandalphon corre en el fondo, nunca bloquea al navegador, tarde
    // lo que tarde); (2) recién ahí arrancar el pollJob() de siempre
    // contra el job real de Sandalphon, igual que rastreo/Instagram.
    const pollHandoff = useCallback((handoffId: string, onDelegated: (jobId: string) => void, onFailed: (msg: string) => void) => {
        stopPoll(googlePollRef);
        googlePollRef.current = setInterval(async () => {
            try {
                const { data } = await api.get(`/api/admin/sandalphon/search-status/${handoffId}`);
                const h = data.data;
                if (h?.status === 'delegated' && h?.sandalphonJobId) {
                    stopPoll(googlePollRef);
                    onDelegated(h.sandalphonJobId);
                } else if (h?.status === 'failed') {
                    stopPoll(googlePollRef);
                    onFailed(h.error || 'Error buscando en Google');
                }
                // 'pending' -> Sandalphon todavía no contestó, seguimos esperando.
            } catch (e: any) {
                stopPoll(googlePollRef);
                console.error('[Sandalphon handoff poll]', e);
                onFailed(describeError(e, 'Error consultando el estado de la búsqueda'));
            }
        }, 3000);
    }, []);

    const pollRealJob = useCallback((realJobId: string, saveHtmlFlag: boolean) => {
        let lastJobStatus: any = null;
        pollJob(realJobId, googlePollRef, (status) => { lastJobStatus = status; }, async () => {
            if (lastJobStatus?.status === 'failed') {
                setGoogleError(lastJobStatus.error || 'Error buscando en Google');
                setGoogleLoading(false);
                saveGoogleProgress(null);
                return;
            }
            try {
                const res = await api.get(`/api/admin/sandalphon/jobs/${realJobId}/results`, { params: { format: 'json' } });
                const items = res.data.data?.items || [];
                const organic = items.flatMap((it: any) => it.organicResults || []);
                setGoogleResults(organic);
                if (saveHtmlFlag) setGoogleRawItems(items);
            } catch (e: any) {
                console.error('[Sandalphon google results]', e);
                setGoogleError(describeError(e, 'Error obteniendo los resultados'));
            } finally {
                setGoogleLoading(false);
                saveGoogleProgress(null);
            }
        });
    }, [pollJob]);

    // Al montar el panel (incluido después de un Ctrl+Shift+R o reabrir la
    // pestaña), si había una búsqueda en curso la retoma sola -- el
    // trabajo real nunca dependió del navegador, solo faltaba que el
    // panel supiera a qué job volver a mirar.
    useEffect(() => {
        try {
            const raw = localStorage.getItem(GOOGLE_SEARCH_STORAGE_KEY);
            if (!raw) return;
            const progress: GoogleSearchProgress = JSON.parse(raw);
            if (!progress?.id || Date.now() - progress.startedAt > GOOGLE_SEARCH_MAX_AGE_MS) {
                saveGoogleProgress(null);
                return;
            }
            setGoogleLoading(true);
            setGoogleSaveHtml(progress.saveHtml);
            if (progress.stage === 'handoff') {
                pollHandoff(
                    progress.id,
                    (realJobId) => {
                        saveGoogleProgress({ stage: 'job', id: realJobId, saveHtml: progress.saveHtml, startedAt: progress.startedAt });
                        pollRealJob(realJobId, progress.saveHtml);
                    },
                    (msg) => { setGoogleError(msg); setGoogleLoading(false); saveGoogleProgress(null); }
                );
            } else {
                pollRealJob(progress.id, progress.saveHtml);
            }
        } catch { /* localStorage con datos corruptos -- se ignora, no bloquea el panel */ }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleGoogleSearch = async () => {
        setGoogleLoading(true);
        setGoogleError('');
        setGoogleResults(null);
        setGoogleRawItems(null);
        try {
            const queryList = queries.split('\n').map(q => q.trim()).filter(Boolean);
            const { data } = await api.post('/api/admin/sandalphon/search', {
                queries: queryList, maxPagesPerQuery: 1, countryCode: countryCode || undefined,
                saveHtml: googleSaveHtml
            });
            const handoffId = data.data?.handoffId;
            if (!handoffId) {
                setGoogleLoading(false);
                setGoogleError('El servidor no devolvió un id de búsqueda.');
                return;
            }
            saveGoogleProgress({ stage: 'handoff', id: handoffId, saveHtml: googleSaveHtml, startedAt: Date.now() });
            pollHandoff(
                handoffId,
                (realJobId) => {
                    saveGoogleProgress({ stage: 'job', id: realJobId, saveHtml: googleSaveHtml, startedAt: Date.now() });
                    pollRealJob(realJobId, googleSaveHtml);
                },
                (msg) => {
                    setGoogleError(msg);
                    setGoogleLoading(false);
                    saveGoogleProgress(null);
                }
            );
        } catch (e: any) {
            console.error('[Sandalphon google]', e);
            setGoogleError(describeError(e, 'Error buscando en Google'));
            setGoogleLoading(false);
            saveGoogleProgress(null);
        }
    };

    const handleCrawlStart = async () => {
        setCrawlStarting(true);
        setCrawlError('');
        setCrawlResults(null);
        setCrawlStatus(null);
        try {
            const urls = crawlUrls.split('\n').map(u => u.trim()).filter(Boolean);
            const { data } = await api.post('/api/admin/sandalphon/crawl', { startUrls: urls, maxPages: 30, maxDepth: 2, extractContacts: true });
            const id = data.data?.id;
            setCrawlJobId(id);
            if (id) {
                pollJob(id, crawlPollRef, setCrawlStatus, async () => {
                    try {
                        const res = await api.get(`/api/admin/sandalphon/jobs/${id}/results`, { params: { format: 'json' } });
                        setCrawlResults(res.data.data || []);
                    } catch (e) { /* resultados quedan sin cargar, el status igual se ve */ }
                });
            }
        } catch (e: any) {
            console.error('[Sandalphon crawl]', e);
            setCrawlError(describeError(e, 'Error iniciando el rastreo'));
        } finally {
            setCrawlStarting(false);
        }
    };

    const handleInstagramStart = async () => {
        setIgStarting(true);
        setIgError('');
        setIgResults(null);
        setIgStatus(null);
        try {
            const usernames = igUsernames.split('\n').map(u => u.trim()).filter(Boolean);
            const { data } = await api.post('/api/admin/sandalphon/instagram', {
                usernames: usernames.length ? usernames : undefined,
                discoverQuery: igDiscoverQuery || undefined,
                discoverMaxProfiles: 10,
                brief: igBrief || undefined
            });
            const id = data.data?.id;
            setIgJobId(id);
            if (id) {
                pollJob(id, igPollRef, setIgStatus, async () => {
                    try {
                        const res = await api.get(`/api/admin/sandalphon/jobs/${id}/results`, { params: { format: 'json' } });
                        setIgResults(res.data.data);
                    } catch (e) { /* resultados quedan sin cargar */ }
                });
            }
        } catch (e: any) {
            console.error('[Sandalphon instagram]', e);
            setIgError(describeError(e, 'Error iniciando el análisis de Instagram'));
        } finally {
            setIgStarting(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex items-start gap-3 bg-slate-900 border border-amber-900/50 rounded-xl p-4">
                <AlertTriangle className="text-amber-400 flex-shrink-0 mt-0.5" size={18} />
                <p className="text-xs text-slate-300">
                    Herramienta interna de prospección propia (Sandalphon) -- para encontrar negocios a
                    quién venderles Alexio, no es una feature que los tenants vean o usen. Google e
                    Instagram prohíben el scraping automatizado en sus términos -- usar con volumen bajo
                    (sin proxies residenciales configurados del lado de Sandalphon).
                </p>
            </div>

            <div className="flex gap-2 border-b border-slate-800">
                <button onClick={() => setTab('prospeccion')} className={`px-4 py-2 text-xs font-bold flex items-center gap-2 border-b-2 transition-colors ${tab === 'prospeccion' ? 'border-amber-500 text-amber-400' : 'border-transparent text-slate-500 hover:text-slate-300'}`}>
                    <Search size={14} /> Prospección
                </button>
                <button onClick={() => setTab('contenido')} className={`px-4 py-2 text-xs font-bold flex items-center gap-2 border-b-2 transition-colors ${tab === 'contenido' ? 'border-amber-500 text-amber-400' : 'border-transparent text-slate-500 hover:text-slate-300'}`}>
                    <Instagram size={14} /> Inteligencia de contenido
                </button>
            </div>

            {tab === 'prospeccion' && (
                <div className="space-y-6">
                    {/* Google */}
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-center gap-2">
                            <Search size={16} className="text-sky-400" />
                            <h3 className="font-bold text-white text-sm">Buscar negocios en Google</h3>
                        </div>
                        <textarea
                            value={queries} onChange={e => setQueries(e.target.value)}
                            placeholder={'Una búsqueda por línea, ej:\nclínica estética Ciudad de México\ncentro de spa Buenos Aires'}
                            rows={3}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-sky-500 outline-none"
                        />
                        <div className="flex items-center gap-2">
                            <input
                                value={countryCode} onChange={e => setCountryCode(e.target.value)}
                                placeholder="Código de país (ej: mx, ar) -- opcional"
                                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:border-sky-500 outline-none"
                            />
                            <button onClick={handleGoogleSearch} disabled={googleLoading || !queries.trim()} className="px-4 py-1.5 rounded-lg text-xs font-bold bg-sky-600/20 border border-sky-500/40 text-sky-400 hover:bg-sky-600/30 transition-all disabled:opacity-50 flex items-center gap-2">
                                {googleLoading ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                                {googleLoading ? 'Buscando...' : 'Buscar'}
                            </button>
                        </div>
                        <label className="flex items-center gap-2 text-[10px] text-slate-500 cursor-pointer">
                            <input type="checkbox" checked={googleSaveHtml} onChange={e => setGoogleSaveHtml(e.target.checked)} className="accent-sky-500" />
                            Modo diagnóstico: guardar el HTML real que devolvió Google (para ver si hay bloqueo no detectado o resultados reales)
                        </label>
                        {googleLoading && (
                            <p className="text-[10px] text-slate-500">
                                Puede tardar varios minutos. Podés cerrar esta pestaña o recargarla tranquilo -- la búsqueda sigue en el servidor y el panel la retoma solo al volver a abrirlo.
                            </p>
                        )}
                        {googleError && <p className="text-[11px] text-red-400">{googleError}</p>}
                        {googleResults && (
                            <div className="space-y-1 max-h-72 overflow-y-auto">
                                {googleResults.length === 0 ? (
                                    <p className="text-[11px] text-slate-500">Sin resultados.</p>
                                ) : googleResults.map((r: any, i: number) => (
                                    <div key={i} className="p-2 bg-slate-950/60 rounded-lg border border-slate-800">
                                        <a href={r.url} target="_blank" rel="noreferrer" className="text-xs text-sky-400 font-semibold hover:underline">{r.title}</a>
                                        <p className="text-[10px] text-slate-500 break-all">{r.displayedUrl || r.url}</p>
                                        {r.description && <p className="text-[10px] text-slate-400 mt-1">{r.description}</p>}
                                    </div>
                                ))}
                                {googleResults.length > 0 && (
                                    <button onClick={() => downloadCsv('prospectos-google.csv', googleResults)} className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white">
                                        <Download size={12} /> Exportar CSV
                                    </button>
                                )}
                            </div>
                        )}
                        {googleRawItems && (
                            <div className="mt-3 p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg space-y-2">
                                <p className="text-[11px] font-bold text-amber-400">🔎 Diagnóstico -- HTML real por página consultada</p>
                                {googleRawItems.map((it: any, i: number) => {
                                    const analysis = it.html ? analyzeHtmlSample(it.html, it.searchQuery?.term) : null;
                                    return (
                                    <div key={i} className="flex items-start justify-between gap-2 text-[10px] text-slate-400 bg-slate-950/60 rounded px-2 py-1.5">
                                        <div className="space-y-1">
                                            <p>"{it.searchQuery?.term}" -- renderizado con <b className="text-slate-300">{it.renderedWith}</b> -- {(it.organicResults || []).length} resultados -- {it.html?.length || 0} chars de HTML</p>
                                            {analysis && (
                                                <p>
                                                    {analysis.strongMatch
                                                        ? <b className="text-red-400">⚠️ bloqueo confirmado: {analysis.strongMatch}</b>
                                                        : analysis.emptySignal
                                                            ? <b className="text-amber-400">Google dice "sin resultados" de verdad</b>
                                                            : <b className="text-emerald-400">sin frase de bloqueo real</b>}
                                                    {analysis.weakCaptchaMention && <span className="text-slate-500"> (ojo: menciona "captcha" suelto en algún script, no concluyente por sí solo)</span>}
                                                    {' -- '}
                                                    {analysis.hasSearchContainer
                                                        ? <b className="text-emerald-400">SÍ tiene el contenedor real de resultados de Google</b>
                                                        : <b className="text-slate-400">no tiene id="search"/"rso" (no es el layout clásico)</b>}
                                                    {' -- '}
                                                    links /url?q= reales: <b className="text-slate-200">{analysis.urlQLinkCount}</b>
                                                    {analysis.topicWord && (
                                                        <> -- "{analysis.topicWord}" aparece <b className="text-slate-200">{analysis.topicHits}</b> veces</>
                                                    )}
                                                </p>
                                            )}
                                        </div>
                                        {it.html && (
                                            <button
                                                onClick={() => {
                                                    const blob = new Blob([it.html], { type: 'text/html' });
                                                    const url = URL.createObjectURL(blob);
                                                    window.open(url, '_blank');
                                                }}
                                                className="flex-shrink-0 px-2 py-1 bg-amber-600/20 border border-amber-500/40 text-amber-400 rounded hover:bg-amber-600/30"
                                            >
                                                Ver HTML
                                            </button>
                                        )}
                                    </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Crawl con contactos */}
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-center gap-2">
                            <Globe size={16} className="text-emerald-400" />
                            <h3 className="font-bold text-white text-sm">Extraer contactos de sitios web</h3>
                        </div>
                        <textarea
                            value={crawlUrls} onChange={e => setCrawlUrls(e.target.value)}
                            placeholder={'Una URL por línea (los sitios reales de los negocios encontrados arriba)'}
                            rows={3}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 outline-none"
                        />
                        <button onClick={handleCrawlStart} disabled={crawlStarting || !crawlUrls.trim()} className="px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-600/30 transition-all disabled:opacity-50 flex items-center gap-2">
                            {crawlStarting ? <Loader2 size={12} className="animate-spin" /> : <Globe size={12} />}
                            Rastrear y extraer contactos
                        </button>
                        {crawlError && <p className="text-[11px] text-red-400">{crawlError}</p>}
                        {crawlJobId && crawlStatus && !crawlResults && (
                            <div className="flex items-center gap-2 text-[11px] text-slate-400">
                                <RefreshCw size={12} className="animate-spin" />
                                Rastreando... ({crawlStatus.status || 'en curso'}{crawlStatus.stats?.pagesScraped ? `, ${crawlStatus.stats.pagesScraped} páginas` : ''})
                            </div>
                        )}
                        {crawlResults && (
                            <div className="space-y-1 max-h-72 overflow-y-auto">
                                <p className="text-[11px] text-emerald-400 flex items-center gap-1"><CheckCircle size={12} /> {crawlResults.length} páginas rastreadas</p>
                                {crawlResults.filter((r: any) => r.contacts && (r.contacts.emails?.length || r.contacts.phones?.length)).map((r: any, i: number) => (
                                    <div key={i} className="p-2 bg-slate-950/60 rounded-lg border border-slate-800">
                                        <a href={r.url} target="_blank" rel="noreferrer" className="text-xs text-emerald-400 hover:underline break-all">{r.url}</a>
                                        {r.contacts?.emails?.length > 0 && <p className="text-[10px] text-slate-300">📧 {r.contacts.emails.join(', ')}</p>}
                                        {r.contacts?.phones?.length > 0 && <p className="text-[10px] text-slate-300">📞 {r.contacts.phones.join(', ')}</p>}
                                    </div>
                                ))}
                                <button onClick={() => downloadCsv('contactos.csv', crawlResults)} className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white">
                                    <Download size={12} /> Exportar CSV
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {tab === 'contenido' && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2">
                        <Instagram size={16} className="text-pink-400" />
                        <h3 className="font-bold text-white text-sm">Análisis de competencia en Instagram</h3>
                    </div>
                    <p className="text-[10px] text-slate-500">Esto NO da leads contactables -- da señales de qué contenido/horarios funcionan en tu nicho, para decidir qué publicar.</p>
                    <input
                        value={igDiscoverQuery} onChange={e => setIgDiscoverQuery(e.target.value)}
                        placeholder="Nicho para descubrir competidores (ej: clínica estética cdmx) -- o dejá vacío y poné usernames abajo"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-pink-500 outline-none"
                    />
                    <textarea
                        value={igUsernames} onChange={e => setIgUsernames(e.target.value)}
                        placeholder={'O usernames concretos, uno por línea'}
                        rows={2}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-pink-500 outline-none"
                    />
                    <input
                        value={igBrief} onChange={e => setIgBrief(e.target.value)}
                        placeholder="Pregunta para la IA (opcional), ej: ¿qué formato funciona mejor?"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-pink-500 outline-none"
                    />
                    <button onClick={handleInstagramStart} disabled={igStarting || (!igDiscoverQuery.trim() && !igUsernames.trim())} className="px-4 py-1.5 rounded-lg text-xs font-bold bg-pink-600/20 border border-pink-500/40 text-pink-400 hover:bg-pink-600/30 transition-all disabled:opacity-50 flex items-center gap-2">
                        {igStarting ? <Loader2 size={12} className="animate-spin" /> : <Instagram size={12} />}
                        Analizar
                    </button>
                    {igError && <p className="text-[11px] text-red-400">{igError}</p>}
                    {igJobId && igStatus && !igResults && (
                        <div className="flex items-center gap-2 text-[11px] text-slate-400">
                            <RefreshCw size={12} className="animate-spin" />
                            Analizando... ({igStatus.status || 'en curso'})
                        </div>
                    )}
                    {igResults && (
                        <div className="space-y-2 max-h-96 overflow-y-auto">
                            {Array.isArray(igResults) ? igResults.map((r: any, i: number) => (
                                <div key={i} className="p-3 bg-slate-950/60 rounded-lg border border-slate-800">
                                    {r.type === 'nicheReport' ? (
                                        <>
                                            <p className="text-xs font-bold text-pink-400">📊 Reporte del nicho</p>
                                            {r.insights && <p className="text-[11px] text-slate-300 mt-1 whitespace-pre-wrap">{r.insights}</p>}
                                        </>
                                    ) : (
                                        <>
                                            <p className="text-xs font-bold text-slate-200">@{r.profile?.username || '?'}</p>
                                            {r.analysis?.engagementRate != null && <p className="text-[10px] text-slate-400">Engagement: {r.analysis.engagementRate}%</p>}
                                        </>
                                    )}
                                </div>
                            )) : (
                                <pre className="text-[10px] text-slate-400 whitespace-pre-wrap">{JSON.stringify(igResults, null, 2)}</pre>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
