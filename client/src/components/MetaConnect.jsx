import React, { useEffect, useState } from 'react';
import { Facebook, Instagram, ShieldCheck, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';
import api from '../services/api';

const DEFAULT_SCOPES = 'pages_messaging,pages_read_engagement,pages_show_list,instagram_basic,instagram_manage_messages';

export default function MetaConnect({ instanceId, companyName }) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [metaConfig, setMetaConfig] = useState({
        appId: import.meta.env.VITE_META_APP_ID || import.meta.env.VITE_FB_APP_ID || '',
        version: 'v19.0',
        scopes: DEFAULT_SCOPES
    });

    useEffect(() => {
        let mounted = true;
        api.get('/api/saas/meta-config')
            .then((res) => {
                if (!mounted) return;
                setMetaConfig((current) => ({
                    appId: res.data?.appId || current.appId,
                    version: res.data?.version || current.version,
                    scopes: res.data?.scopes || current.scopes
                }));
            })
            .catch((err) => {
                const fallbackAppId = import.meta.env.VITE_META_APP_ID || import.meta.env.VITE_FB_APP_ID;
                if (!fallbackAppId && mounted) {
                    setError(err.response?.data?.error || 'META_APP_ID no está configurado en el backend.');
                }
            });

        return () => { mounted = false; };
    }, []);

    useEffect(() => {
        if (!metaConfig.appId) return;

        const initFacebookSdk = () => {
            if (!window.FB) return;
            window.FB.init({
                appId: metaConfig.appId,
                cookie: true,
                xfbml: true,
                version: metaConfig.version
            });
        };

        if (window.FB) {
            initFacebookSdk();
        } else {
            const previousInit = window.fbAsyncInit;
            window.fbAsyncInit = function () {
                if (typeof previousInit === 'function') previousInit();
                initFacebookSdk();
            };
        }
    }, [metaConfig.appId, metaConfig.version]);

    const handleConnect = () => {
        if (!metaConfig.appId) {
            setError('META_APP_ID no está configurado. Configurá META_APP_ID en Render o VITE_META_APP_ID en el frontend.');
            return;
        }
        if (!window.FB) {
            setError('Facebook SDK no cargó. Verificá CSP para connect.facebook.net y recargá la página.');
            return;
        }

        setLoading(true);
        setError(null);
        window.FB.login((response) => {
            if (response.authResponse) {
                api.post('/api/saas/meta-connect', {
                    userAccessToken: response.authResponse.accessToken,
                    companyName,
                    instanceId
                })
                .then(res => {
                    const data = res.data;
                    if (data.error) throw new Error(data.error);
                    const failed = data.failed?.length ? ` (${data.failed.length} página(s) con advertencias)` : '';
                    alert(`¡Éxito! Se conectaron ${data.total} páginas/cuentas de Meta.${failed}`);
                    window.location.reload();
                })
                .catch(err => {
                    const apiError = err.response?.data;
                    setError(apiError?.detail || apiError?.error || err.message);
                    setLoading(false);
                });
            } else {
                setLoading(false);
                setError('Login cancelado o permisos no autorizados.');
            }
        }, {
            scope: metaConfig.scopes,
            return_scopes: true
        });
    };

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-md mx-auto mt-8 bg-slate-900/50 backdrop-blur-xl border border-blue-500/20 rounded-2xl p-6 shadow-2xl relative overflow-hidden group"
        >
            <div className="absolute inset-0 bg-gradient-to-tr from-blue-600/10 via-transparent to-pink-500/10 opacity-50 group-hover:opacity-100 transition-opacity duration-1000" />

            <div className="relative z-10 flex flex-col items-center text-center">
                <div className="flex items-center gap-4 mb-4">
                    <div className="p-3 bg-blue-600/20 rounded-full border border-blue-500/30 text-blue-400 shadow-[0_0_15px_rgba(37,99,235,0.3)]">
                        <Facebook size={28} />
                    </div>
                    <div className="p-3 bg-pink-600/20 rounded-full border border-pink-500/30 text-pink-400 shadow-[0_0_15px_rgba(219,39,119,0.3)]">
                        <Instagram size={28} />
                    </div>
                </div>

                <h3 className="text-xl font-bold text-white mb-2 tracking-tight">Conectar Omnicanal</h3>
                <p className="text-sm text-slate-400 mb-6">
                    Vincula directamente tu Fanpage y tu cuenta de Instagram Business para que ALEX IO responda de forma automática y unificada.
                </p>

                {error && (
                    <div className="w-full bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-lg text-sm mb-4">
                        {error}
                    </div>
                )}

                <button
                    onClick={handleConnect}
                    disabled={loading || !metaConfig.appId}
                    className="w-full py-3 px-6 bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white font-bold rounded-xl shadow-lg shadow-blue-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                    {loading ? (
                        <>
                            <RefreshCw size={18} className="animate-spin" />
                            Conectando con Meta...
                        </>
                    ) : (
                        <>
                            <ShieldCheck size={18} />
                            Continuar con Facebook
                        </>
                    )}
                </button>
            </div>
        </motion.div>
    );
}
