import React, { useState, useEffect, useCallback } from 'react';
import { Facebook, Instagram, ShieldCheck, Lock, RefreshCw, Unplug, CheckCircle, Smartphone, Loader2 } from 'lucide-react';
import api from '../api';

// 19 julio 2026: reescrito por completo. El flujo viejo (api.get('/meta/auth/url')
// -> metaAuthRoutes.js) tenía 2 bugs reales que lo dejaban inutilizable:
// 1. La URL le faltaba el prefijo /api (pegaba a `${base}/meta/auth/url`, que
//    nunca existió -- siempre 404, el botón "Conectar con Facebook" no hacía
//    nada real).
// 2. Aunque se arreglara la URL, ese flujo (redirect a Facebook + callback en
//    el backend) solo guarda un User Token en la tabla `meta_accounts` -- NUNCA
//    completa el "paso 3" (elegir qué Página/cuenta de Instagram conectar,
//    suscribir webhooks, y escribir `external_mapping_key` en
//    `whatsapp_sessions`). Sin ese paso, el webhook real de Meta
//    (`routes/webhooks-multi.js` -> `resolveInstanceId()`) nunca puede
//    encontrar la sesión del tenant -- ningún mensaje de Instagram/Messenger
//    llegaría jamás al bot correcto, sin importar que el resto del pipeline
//    (adapterFactory, instagramDirectAPI, facebookMessengerAPI) esté 100%
//    funcional.
//
// Ya existía, completo y sin usar, el backend correcto:
// `server/services/metaOAuth.js` (montado en `/api/saas/meta-connect`,
// `/api/saas/meta-pages`, `/api/saas/meta-disconnect/:instanceId`,
// `/api/saas/meta-config`) -- hace TODO el flujo real: intercambia el token,
// lista páginas + cuentas de Instagram vinculadas, suscribe webhooks, y
// guarda cada una en `whatsapp_sessions` con el `external_mapping_key`
// correcto. Este componente ahora usa ese backend en vez de reinventar nada.
export default function MetaConnect({ instanceId, companyName }) {
    const [billingData, setBillingData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [connecting, setConnecting] = useState(false);
    const [sdkReady, setSdkReady] = useState(false);
    const [metaConfig, setMetaConfig] = useState(null);
    const [pages, setPages] = useState([]);
    const [error, setError] = useState('');

    const loadStatus = useCallback(async () => {
        try {
            const { data } = await api.get('/api/billing/status');
            setBillingData(data);
        } catch (err) {
            console.error('Error cargando billing en MetaConnect', err);
        } finally {
            setLoading(false);
        }
    }, []);

    const loadPages = useCallback(async () => {
        try {
            const { data } = await api.get('/api/saas/meta-pages');
            setPages(data.pages || []);
        } catch (err) {
            console.error('Error cargando páginas de Meta', err);
        }
    }, []);

    useEffect(() => {
        loadStatus();
        loadPages();
    }, [loadStatus, loadPages]);

    // Carga el SDK de Facebook y lo inicializa con el App ID real del
    // servidor (nunca hardcodeado en el frontend) -- solo cuando el tenant
    // es Enterprise, para no cargar el script de terceros para nadie más.
    useEffect(() => {
        const isEnterprise = billingData?.plan?.toLowerCase() === 'enterprise' || billingData?.plan?.toLowerCase() === 'superadmin';
        if (!isEnterprise || sdkReady || metaConfig) return;

        let cancelled = false;
        (async () => {
            try {
                const { data } = await api.get('/api/saas/meta-config');
                if (cancelled) return;
                setMetaConfig(data);

                if (window.FB) {
                    window.FB.init({ appId: data.appId, version: data.version, xfbml: false, cookie: true });
                    setSdkReady(true);
                    return;
                }

                window.fbAsyncInit = () => {
                    window.FB.init({ appId: data.appId, version: data.version, xfbml: false, cookie: true });
                    setSdkReady(true);
                };

                if (!document.getElementById('facebook-jssdk')) {
                    const script = document.createElement('script');
                    script.id = 'facebook-jssdk';
                    script.src = 'https://connect.facebook.net/es_LA/sdk.js';
                    script.async = true;
                    script.defer = true;
                    document.body.appendChild(script);
                }
            } catch (err) {
                if (!cancelled) setError(err.response?.data?.error || 'No se pudo cargar la configuración de Meta.');
            }
        })();

        return () => { cancelled = true; };
    }, [billingData, sdkReady, metaConfig]);

    // 26 julio 2026: `forceReauth` agrega `auth_type: 'reauthenticate'` al
    // FB.login(). Sin esto, si el usuario ya autorizó la app antes,
    // Facebook devuelve el login instantáneo reusando la autorización
    // vieja -- sin volver a mostrar el selector de páginas -- y si esa
    // autorización vieja no tenía ninguna página seleccionada (o quedó
    // "vacía" tras un reset), el connect falla con "No se pudo conectar
    // ninguna página" aunque el usuario SÍ tenga páginas reales. Forzar
    // reautenticación obliga a Facebook a mostrar el flujo completo de
    // selección de páginas de nuevo.
    const handleConnectOAuth = (forceReauth = false) => {
        if (!window.FB || !sdkReady) {
            setError('El SDK de Facebook todavía se está cargando. Esperá unos segundos y reintentá.');
            return;
        }
        setError('');
        setConnecting(true);

        const loginOptions = metaConfig?.configId
            ? { config_id: metaConfig.configId, ...(forceReauth ? { auth_type: 'reauthenticate' } : {}) }
            : { scope: metaConfig?.scopes, ...(forceReauth ? { auth_type: 'reauthenticate' } : {}) };

        window.FB.login((response) => {
            if (!response.authResponse) {
                setConnecting(false);
                setError('Cancelaste el login de Facebook o no otorgaste los permisos requeridos.');
                return;
            }

            (async () => {
                try {
                    const { data } = await api.post('/api/saas/meta-connect', {
                        userAccessToken: response.authResponse.accessToken,
                        companyName,
                        instanceId
                    });
                    if (data.failed?.length) {
                        console.warn('[MetaConnect] Algunas páginas no se pudieron conectar:', data.failed);
                    }
                    await loadPages();
                } catch (err) {
                    // Mostrar también el `detail` (mensaje real de Facebook) --
                    // antes solo se veía "Error conectando con Meta" genérico y
                    // la causa real quedaba oculta en el campo detail.
                    const base = err.response?.data?.error || err.message || 'Error conectando con Meta.';
                    const detail = err.response?.data?.detail;
                    const hint = err.response?.data?.hint;
                    let fullMsg = base;
                    if (detail && detail !== base) fullMsg += ` — ${detail}`;
                    if (hint) fullMsg += ` (${hint})`;
                    setError(fullMsg);
                } finally {
                    setConnecting(false);
                }
            })();
        }, loginOptions);
    };

    const handleDisconnect = async (pageInstanceId) => {
        if (!window.confirm('¿Seguro que deseas desconectar este canal? El bot dejará de responder ahí.')) return;
        try {
            await api.delete(`/api/saas/meta-disconnect/${pageInstanceId}`);
            await loadPages();
        } catch (err) {
            setError(err.response?.data?.error || 'Error desconectando el canal.');
        }
    };

    // Reset completo: borra las filas de Meta del tenant y fuerza el
    // login de Facebook de cero (con reautenticación) -- pensado para
    // el caso "quedó en un estado raro / desconectado y reconectar
    // normal no funciona", en vez de tener que ir a tocar la base a mano.
    const [resetting, setResetting] = useState(false);
    const handleFullReset = async () => {
        if (!window.confirm('Esto borra por completo la conexión de Meta guardada (Messenger + Instagram) y te va a pedir volver a autorizar todo de cero. ¿Continuar?')) return;
        setResetting(true);
        setError('');
        try {
            await api.post('/api/saas/meta-reset');
            await loadPages();
            handleConnectOAuth(true); // forceReauth=true: que Facebook muestre el selector de páginas de nuevo
        } catch (err) {
            setError(err.response?.data?.error || 'Error restableciendo la conexión de Meta.');
        } finally {
            setResetting(false);
        }
    };

    if (loading) return <div className="p-8 text-center text-slate-400">Cargando módulos empresariales...</div>;

    const isEnterprise = billingData?.plan?.toLowerCase() === 'enterprise' || billingData?.plan?.toLowerCase() === 'superadmin';

    // Paso 1: No tiene plan Enterprise
    if (!isEnterprise) {
        return (
            <div className="max-w-4xl mx-auto p-6">
                <div className="bg-slate-900 border border-slate-700 rounded-2xl p-8 text-center relative overflow-hidden flex flex-col items-center">
                    <div className="absolute top-0 right-0 p-8 opacity-5">
                        <ShieldCheck size={150} />
                    </div>

                    <div className="w-16 h-16 bg-slate-800 rounded-full flex items-center justify-center mb-4 z-10 border border-slate-700 shadow-xl">
                        <Lock className="text-slate-400" size={24} />
                    </div>

                    <h3 className="text-xl font-bold text-white mb-2 z-10">Módulo Enterprise Requerido</h3>
                    <p className="text-slate-400 max-w-md mx-auto mb-8 z-10">
                        La conexión oficial a WhatsApp Cloud API y el soporte para Instagram Direct están reservados para clientes Enterprise.
                    </p>

                    <button
                        className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-8 rounded-xl z-10 transition-all flex items-center gap-2"
                        onClick={() => alert("Contacta a soporte para actualizar a plan Enterprise personalizado.")}
                    >
                        <ShieldCheck size={18} /> Contactar Ventas
                    </button>
                </div>
            </div>
        );
    }

    const messengerPages = pages.filter(p => p.provider === 'messenger' || p.provider === 'facebook');
    const instagramPages = pages.filter(p => p.provider === 'instagram');

    // Ya tiene al menos un canal conectado
    if (pages.length > 0) {
        return (
            <div className="max-w-4xl mx-auto p-6">
                <h2 className="text-2xl font-black text-white mb-6 flex items-center gap-2">
                    <Facebook className="text-blue-500" />
                    Meta Business Center
                </h2>

                {error && (
                    <div className="bg-red-500/10 border border-red-500/30 p-4 rounded-xl mb-6 text-sm text-red-300">
                        {error}
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Messenger */}
                    <div className="bg-slate-800 border border-emerald-900/50 p-6 rounded-xl relative overflow-hidden">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 bg-emerald-900/50 rounded-lg">
                                <Smartphone className="text-emerald-400" size={20} />
                            </div>
                            <div>
                                <h3 className="font-bold text-white">Facebook Messenger</h3>
                                <p className="text-xs text-emerald-400 font-bold">
                                    {messengerPages.length > 0 ? `${messengerPages.length} PÁGINA(S) ACTIVA(S)` : 'SIN PÁGINAS'}
                                </p>
                            </div>
                        </div>
                        {messengerPages.length === 0 ? (
                            <p className="text-sm text-slate-400 mb-4">Ninguna página de Facebook conectada todavía.</p>
                        ) : (
                            <ul className="space-y-2 mb-4">
                                {messengerPages.map(p => (
                                    <li key={p.instance_id} className="flex items-center justify-between bg-slate-900 rounded-lg px-3 py-2">
                                        <span className="text-sm text-slate-200 truncate">{p.company_name}</span>
                                        <button onClick={() => handleDisconnect(p.instance_id)} className="text-red-400 hover:text-red-300 text-xs font-bold flex items-center gap-1">
                                            <Unplug size={12} /> Desconectar
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    {/* Instagram DM */}
                    <div className="bg-slate-800 border border-pink-900/50 p-6 rounded-xl">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 bg-pink-900/50 rounded-lg">
                                <Instagram className="text-pink-400" size={20} />
                            </div>
                            <div>
                                <h3 className="font-bold text-white">Instagram Direct</h3>
                                <p className="text-xs text-pink-400 font-bold">
                                    {instagramPages.length > 0 ? `${instagramPages.length} CUENTA(S) ACTIVA(S)` : 'SIN CUENTAS'}
                                </p>
                            </div>
                        </div>
                        {instagramPages.length === 0 ? (
                            <p className="text-sm text-slate-400 mb-4">Ninguna cuenta de Instagram Business vinculada todavía (necesita estar linkeada a una Página de Facebook).</p>
                        ) : (
                            <ul className="space-y-2 mb-4">
                                {instagramPages.map(p => (
                                    <li key={p.instance_id} className="flex items-center justify-between bg-slate-900 rounded-lg px-3 py-2">
                                        <span className="text-sm text-slate-200 truncate">{p.company_name}</span>
                                        <button onClick={() => handleDisconnect(p.instance_id)} className="text-red-400 hover:text-red-300 text-xs font-bold flex items-center gap-1">
                                            <Unplug size={12} /> Desconectar
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>

                <div className="mt-8 bg-slate-900 border border-slate-700 p-6 rounded-xl flex items-center justify-between flex-wrap gap-4">
                    <div>
                        <h4 className="font-bold text-white mb-1">Conectar otra página</h4>
                        <p className="text-xs text-slate-400">Podés vincular más páginas de Facebook (y sus Instagram linkeados) cuando quieras.</p>
                    </div>
                    <button
                        onClick={() => handleConnectOAuth(true)}
                        disabled={connecting || !sdkReady}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg font-bold text-sm flex items-center gap-2 transition-colors"
                    >
                        {connecting ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                        {connecting ? 'Conectando...' : 'Conectar con Facebook'}
                    </button>
                </div>

                {/* 26 julio 2026: si un canal quedó en un estado raro (ej.
                    desconectado a medias) y "Conectar con Facebook" no
                    alcanza para arreglarlo -- Facebook a veces reusa el
                    login viejo sin volver a mostrar el selector de páginas --
                    este botón borra todo y fuerza un login de cero. */}
                <div className="mt-4 bg-slate-900/50 border border-red-900/30 p-4 rounded-xl flex items-center justify-between flex-wrap gap-4">
                    <div>
                        <h4 className="font-bold text-red-300 text-sm mb-1">¿Algo quedó mal conectado?</h4>
                        <p className="text-xs text-slate-500">Borra por completo la conexión de Meta guardada y te hace autorizar todo de cero (elegir páginas de nuevo).</p>
                    </div>
                    <button
                        onClick={handleFullReset}
                        disabled={resetting || connecting || !sdkReady}
                        className="px-4 py-2 bg-red-900/40 hover:bg-red-900/60 border border-red-800 disabled:opacity-50 text-red-300 rounded-lg font-bold text-sm flex items-center gap-2 transition-colors"
                    >
                        {resetting ? <Loader2 size={16} className="animate-spin" /> : <Unplug size={16} />}
                        {resetting ? 'Restableciendo...' : 'Restablecer conexión'}
                    </button>
                </div>
            </div>
        );
    }

    // Paso 2: Plan Enterprise, sin ninguna página conectada todavía
    return (
        <div className="max-w-4xl mx-auto p-6">
            <h2 className="text-2xl font-black text-white mb-6">Conectar Meta Cloud API</h2>

            {error && (
                <div className="bg-red-500/10 border border-red-500/30 p-4 rounded-xl mb-6 text-sm text-red-300">
                    {error}
                </div>
            )}

            <div className="bg-slate-800 border border-blue-900/50 rounded-2xl p-8 flex flex-col md:flex-row items-center gap-8">
                <div className="flex-1 space-y-4">
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                        <CheckCircle className="text-emerald-500" /> Beneficios Enterprise
                    </h3>
                    <ul className="space-y-3 text-slate-300 text-sm">
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Cero baneos:</strong> API oficial avalada por Meta.</p>
                        </li>
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Instagram DMs:</strong> Unifica Messenger e Instagram en el mismo cerebro de IA.</p>
                        </li>
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Plantillas Masivas:</strong> Envío de campañas proactivas aprobadas.</p>
                        </li>
                    </ul>
                </div>

                <div className="w-full md:w-auto flex flex-col items-center p-6 bg-slate-900 rounded-xl border border-slate-700">
                    <Facebook size={48} className="text-blue-500 mb-4" />
                    <button
                        onClick={() => handleConnectOAuth(true)}
                        disabled={connecting || !sdkReady}
                        className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold py-3 px-8 rounded-xl shadow-lg transition-all flex items-center gap-2 whitespace-nowrap"
                    >
                        {connecting ? <Loader2 size={18} className="animate-spin" /> : null}
                        {connecting ? 'Conectando...' : 'Conectar con Facebook'}
                    </button>
                    <p className="text-xs text-slate-500 mt-4 text-center max-w-[220px]">
                        {sdkReady ? 'Se abrirá una ventana de Facebook para seleccionar tus Páginas.' : 'Cargando el conector de Facebook...'}
                    </p>
                </div>
            </div>
        </div>
    );
}
