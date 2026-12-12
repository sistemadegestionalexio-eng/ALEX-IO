// YCloudConnect.jsx — Conector WhatsApp Business App Coexistence vía YCloud
// (Embedded Signup de Meta con YCloud como BSP)
//
// 24 agosto 2026: componente nuevo, modelado sobre MetaConnect.jsx y
// WhatsAppConnect.jsx. Carga la config del servidor, usa FB.login con
// el template de WhatsApp Embedded Signup, y al terminar hace POST
// /api/saas/ycloud/bind para guardar la conexión en whatsapp_sessions.
//
// Modo BYO (12 dic 2026, docs/PENDIENTES-ALEXIO.md punto 0): el popup de
// Embedded Signup de Meta es el mismo para los dos modos -- ahí el
// comercio solo vincula su número de WhatsApp. Lo que decide QUIÉN paga
// el consumo es el `apiKey` que se manda en el bind final
// (POST /ycloud/bind): con la clave global de la plataforma (modo
// `plataforma`, default) o con la clave propia que el comercio generó en
// SU cuenta de YCloud (modo `propia`). Por eso el selector de modo y el
// campo de API key van ANTES de abrir el popup de Meta, no después.
// NO CONFIRMADO con una cuenta YCloud real separada todavía (ver el
// comentario en server/routes/saas/ycloudRoutes.js) -- falta una prueba
// de punta a punta antes de anunciar esto a comercios reales.
import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../services/api';
import { motion } from 'framer-motion';
import { Loader2, CheckCircle2, AlertCircle, Smartphone, RefreshCw, Copy, Check, ExternalLink, Wallet } from 'lucide-react';

const YCloudConnect = ({ instanceId, companyName, onConnected }) => {
    const [status, setStatus] = useState('idle'); // idle | loading | ready | connecting | success | error
    const [errorMsg, setErrorMsg] = useState('');
    const [ycloudConfig, setYcloudConfig] = useState(null);
    const [sdkLoaded, setSdkLoaded] = useState(false);
    const messageListenerRef = useRef(null);

    // Default 'propia' (decisión del dueño, 12 dic 2026: BYO por defecto
    // para todos). 'plataforma' solo se ofrece si el servidor confirma que
    // el plan califica (ver ycloudConfig.allowPlatformMode) -- Starter/Pro
    // ni ven la opción.
    const [ycloudMode, setYcloudMode] = useState('propia'); // 'plataforma' | 'propia'
    const [ownApiKey, setOwnApiKey] = useState('');
    const [webhookInfo, setWebhookInfo] = useState(null); // { webhookUrl, webhookSecret, webhookInstructions }
    const [copied, setCopied] = useState(null); // 'url' | 'secret' | null

    // Saldo prepago (12 dic 2026, decisión 2 del dueño): solo existe para
    // comercios en modo `plataforma` con la wallet habilitada a mano por
    // un SUPERADMIN -- para cualquier otro caso (BYO, o plataforma sin
    // wallet) `walletInfo.enabled` queda en false y no se muestra nada.
    // Es a nivel tenant, no de esta instancia puntual -- por eso se pide
    // aparte de /ycloud-config, que es config estática del servidor.
    const [walletInfo, setWalletInfo] = useState(null); // { enabled, balanceCents } | null mientras carga

    const copyToClipboard = (text, which) => {
        navigator.clipboard?.writeText(text).then(() => {
            setCopied(which);
            setTimeout(() => setCopied(null), 2000);
        });
    };

    useEffect(() => {
        api.get('/api/saas/ycloud-wallet')
            .then(res => setWalletInfo(res.data))
            .catch(() => setWalletInfo({ enabled: false }));
    }, []);

    // ── 1. Fetch YCloud config from backend ──────────────────────────────
    useEffect(() => {
        const loadConfig = async () => {
            setStatus('loading');
            try {
                const res = await api.get('/api/saas/ycloud-config');
                setYcloudConfig(res.data);
                setStatus('ready');
            } catch (e) {
                const msg = e.response?.data?.error || e.message || 'No se pudo cargar la configuración de YCloud';
                setErrorMsg(msg);
                setStatus('error');
            }
        };
        loadConfig();
    }, []);

    // ── 2. Load Facebook SDK ─────────────────────────────────────────────
    useEffect(() => {
        if (!ycloudConfig?.appId) return;

        // Reuse if already loaded (same pattern as MetaConnect.jsx)
        if (window.FB) {
            window.FB.init({
                appId: ycloudConfig.appId,
                cookie: true,
                xfbml: false,
                version: ycloudConfig.version || 'v19.0'
            });
            setSdkLoaded(true);
            return;
        }

        window.fbAsyncInit = function () {
            window.FB.init({
                appId: ycloudConfig.appId,
                cookie: true,
                xfbml: false,
                version: ycloudConfig.version || 'v19.0'
            });
            setSdkLoaded(true);
        };

        if (!document.getElementById('facebook-jssdk')) {
            const script = document.createElement('script');
            script.id = 'facebook-jssdk';
            script.src = 'https://connect.facebook.net/en_US/sdk.js';
            script.async = true;
            script.defer = true;
            document.body.appendChild(script);
        }
    }, [ycloudConfig]);

    // ── 3. Handle Embedded Signup completion via postMessage ──────────────
    const handleBind = useCallback(async (data) => {
        const { business_id, waba_id, phone_number_id } = data;
        if (!waba_id || !phone_number_id) {
            setErrorMsg('Meta no devolvió waba_id o phone_number_id. Intentá de nuevo.');
            setStatus('error');
            return;
        }

        setStatus('connecting');
        try {
            const res = await api.post('/api/saas/ycloud/bind', {
                instanceId: instanceId || undefined,
                wabaId: waba_id,
                phoneNumberId: phone_number_id,
                businessId: business_id || null,
                companyName: companyName || 'Alex Bot',
                ycloudMode,
                apiKey: ycloudMode === 'propia' ? ownApiKey.trim() : undefined
            });

            setStatus('success');
            if (res.data.webhookUrl) {
                setWebhookInfo({
                    webhookUrl: res.data.webhookUrl,
                    webhookSecret: res.data.webhookSecret,
                    webhookInstructions: res.data.webhookInstructions
                });
            }
            if (onConnected) {
                onConnected({
                    instanceId: res.data.instanceId,
                    wabaId: res.data.wabaId,
                    status: 'online',
                    provider: 'ycloud'
                });
            }
        } catch (e) {
            const msg = e.response?.data?.error || e.message || 'Error conectando con YCloud';
            setErrorMsg(msg);
            setStatus('error');
        }
    }, [instanceId, companyName, onConnected, ycloudMode, ownApiKey]);

    // ── 4. Listen for Facebook postMessage events ────────────────────────
    useEffect(() => {
        if (messageListenerRef.current) {
            window.removeEventListener('message', messageListenerRef.current);
        }

        const listener = (event) => {
            if (event.origin !== 'https://www.facebook.com') return;
            let data;
            try { data = JSON.parse(event.data); } catch { return; }
            if (data.type !== 'WA_EMBEDDED_SIGNUP') return;

            if (data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' ||
                (data.event === 'FINISH' && data.data?.is_wa_login_user)) {
                handleBind(data.data || {});
            } else if (data.event === 'CANCEL') {
                setErrorMsg('Conexión cancelada por el usuario.');
                setStatus('ready');
            } else if (data.event === 'ERROR') {
                setErrorMsg(data.data?.error_message || 'Error en el proceso de conexión con Meta.');
                setStatus('error');
            }
        };

        messageListenerRef.current = listener;
        window.addEventListener('message', listener);

        return () => window.removeEventListener('message', listener);
    }, [handleBind]);

    // ── 5. Launch FB.login with Embedded Signup ──────────────────────────
    const handleStartSignup = () => {
        if (!window.FB || !ycloudConfig) {
            setErrorMsg('El SDK de Facebook no está listo. Recargá la página e intentá de nuevo.');
            setStatus('error');
            return;
        }
        if (ycloudMode === 'propia' && !ownApiKey.trim()) {
            setErrorMsg('Pegá tu API Key de YCloud antes de conectar.');
            setStatus('error');
            return;
        }

        setErrorMsg('');
        setStatus('connecting');

        window.FB.login((response) => {
            if (!response.authResponse) {
                setErrorMsg('Inicio de sesión cancelado o fallido.');
                setStatus('ready');
            }
            // The actual result comes via the postMessage listener above
        }, {
            config_id: ycloudConfig.configId,
            response_type: 'code',
            override_default_response_type: true,
            extras: {
                setup: { solutionID: ycloudConfig.solutionID },
                sessionInfoVersion: 3,
                featureType: 'whatsapp_business_app_onboarding'
            }
        });
    };

    // ── 6. Render ────────────────────────────────────────────────────────
    return (
        <motion.div
            key="ycloud-view"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="w-full"
        >
            <div className="bg-green-500/10 w-20 h-20 rounded-[2rem] flex items-center justify-center mb-6 mx-auto border border-green-500/20">
                <Smartphone size={40} className="text-green-500" />
            </div>
            <h2 className="text-2xl font-bold mb-2 text-white">WhatsApp Business</h2>
            <p className="text-sm text-slate-400 mb-8 max-w-sm mx-auto">
                Conectá tu WhatsApp Business App real vía YCloud. Sin verificación de Meta, gratis.
            </p>

            {walletInfo?.enabled && (
                <div className="w-full max-w-sm mx-auto mb-8 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex items-center gap-3">
                    <div className="bg-emerald-500/15 p-2.5 rounded-xl shrink-0">
                        <Wallet size={20} className="text-emerald-400" />
                    </div>
                    <div className="text-left">
                        <p className="text-[9px] font-black uppercase tracking-widest text-emerald-400/80">Saldo prepago de WhatsApp</p>
                        <p className="text-xl font-bold text-white">
                            ${(walletInfo.balanceCents / 100).toFixed(2)} <span className="text-xs font-normal text-slate-400">USD</span>
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5">Se descuenta por cada mensaje que entra y sale. Para cargar más, contactanos.</p>
                    </div>
                </div>
            )}

            {status === 'loading' && (
                <div className="text-center py-10">
                    <Loader2 size={32} className="animate-spin text-slate-600 mx-auto mb-2" />
                    <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">Cargando configuración...</p>
                </div>
            )}

            {status === 'ready' && sdkLoaded && (
                <div className="flex flex-col items-center gap-6">
                    <div className="w-full max-w-sm bg-white/5 border border-white/10 rounded-2xl p-4 text-left">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-3">¿Quién paga el consumo de WhatsApp?</p>

                        {ycloudConfig?.allowPlatformMode && (
                            <div className="flex gap-2 mb-3">
                                <button
                                    type="button"
                                    onClick={() => setYcloudMode('plataforma')}
                                    className={`flex-1 py-2.5 px-3 rounded-xl text-[11px] font-bold transition-all border ${ycloudMode === 'plataforma' ? 'bg-green-600 border-green-500 text-white' : 'bg-white/5 border-white/10 text-slate-400 hover:bg-white/10'}`}
                                >
                                    Lo maneja la plataforma
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setYcloudMode('propia')}
                                    className={`flex-1 py-2.5 px-3 rounded-xl text-[11px] font-bold transition-all border ${ycloudMode === 'propia' ? 'bg-green-600 border-green-500 text-white' : 'bg-white/5 border-white/10 text-slate-400 hover:bg-white/10'}`}
                                >
                                    Traigo mi propia cuenta
                                </button>
                            </div>
                        )}

                        {ycloudMode === 'propia' && (
                            <div className="space-y-2">
                                <ol className="text-[11px] text-slate-400 list-decimal list-inside space-y-1">
                                    <li>
                                        Creá una cuenta gratis en{' '}
                                        <a href="https://www.ycloud.com" target="_blank" rel="noreferrer" className="text-green-400 underline inline-flex items-center gap-0.5">ycloud.com <ExternalLink size={10} /></a>
                                    </li>
                                    <li>Andá a Settings → API Keys y generá una</li>
                                    <li>Pegala acá abajo</li>
                                </ol>
                                <input
                                    type="text"
                                    value={ownApiKey}
                                    onChange={(e) => setOwnApiKey(e.target.value)}
                                    placeholder="Tu API Key de YCloud"
                                    className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-green-500/50"
                                />
                                <p className="text-[10px] text-slate-500">
                                    El consumo de WhatsApp se factura directo a tu cuenta de YCloud, sin recargo nuestro.
                                </p>
                            </div>
                        )}
                        {ycloudMode === 'plataforma' && (
                            <p className="text-[10px] text-slate-500">
                                Nosotros gestionamos la cuenta y el número por vos (plan Enterprise, a medida o marca blanca).
                            </p>
                        )}
                    </div>

                    <button
                        onClick={handleStartSignup}
                        className="group/btn w-56 h-56 bg-gradient-to-br from-green-600 to-green-700 hover:from-green-500 hover:to-green-600 rounded-[3rem] flex flex-col items-center justify-center border border-white/10 shadow-2xl transition-all hover:scale-105 active:scale-95"
                    >
                        <div className="bg-white/10 p-4 rounded-2xl mb-4 group-hover/btn:rotate-12 transition-transform">
                            <Smartphone size={48} className="text-white" />
                        </div>
                        <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white">Conectar WA Business</span>
                    </button>
                    <p className="text-[10px] text-slate-500 max-w-xs text-center">
                        Se abrirá una ventana de Meta. Ahí vas a ingresar tu número y va a aparecer un
                        <strong className="text-slate-300"> código QR</strong> -- escaneálo con la app de
                        WhatsApp Business de tu celular (Ajustes → Dispositivos vinculados), igual que
                        cuando vinculás WhatsApp Web. No cierres la ventana hasta que termine.
                    </p>
                </div>
            )}

            {status === 'connecting' && (
                <div className="text-center py-10">
                    <Loader2 size={32} className="animate-spin text-green-500 mx-auto mb-2" />
                    <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Conectando con WhatsApp Business...</p>
                </div>
            )}

            {status === 'success' && (
                <div className="text-center py-10">
                    <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="w-24 h-24 bg-emerald-500/10 rounded-[2rem] flex items-center justify-center mx-auto mb-4 border-2 border-emerald-500/50 shadow-[0_0_50px_rgba(16,185,129,0.2)]"
                    >
                        <CheckCircle2 size={48} className="text-emerald-500" />
                    </motion.div>
                    <p className="text-sm text-emerald-400 font-bold uppercase tracking-widest">¡WhatsApp Business conectado!</p>
                    <p className="text-[10px] text-slate-500 mt-2">Tu bot ya puede recibir y enviar mensajes.</p>

                    {webhookInfo && (
                        <div className="mt-6 max-w-sm mx-auto bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 text-left">
                            <p className="text-[10px] font-black uppercase tracking-widest text-amber-400 mb-2">Un último paso en TU cuenta de YCloud</p>
                            <p className="text-[11px] text-slate-400 mb-3">{webhookInfo.webhookInstructions}</p>

                            <label className="text-[9px] font-bold uppercase tracking-widest text-slate-500">URL del webhook</label>
                            <div className="flex items-center gap-2 bg-black/30 border border-white/10 rounded-xl px-3 py-2 mb-2">
                                <code className="text-[10px] text-slate-300 truncate flex-1">{webhookInfo.webhookUrl}</code>
                                <button onClick={() => copyToClipboard(webhookInfo.webhookUrl, 'url')} className="text-slate-400 hover:text-white shrink-0">
                                    {copied === 'url' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                </button>
                            </div>

                            <label className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Secreto de firma</label>
                            <div className="flex items-center gap-2 bg-black/30 border border-white/10 rounded-xl px-3 py-2">
                                <code className="text-[10px] text-slate-300 truncate flex-1">{webhookInfo.webhookSecret}</code>
                                <button onClick={() => copyToClipboard(webhookInfo.webhookSecret, 'secret')} className="text-slate-400 hover:text-white shrink-0">
                                    {copied === 'secret' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {status === 'error' && (
                <div className="text-center py-10">
                    <div className="w-24 h-24 bg-rose-500/10 rounded-[2rem] flex items-center justify-center mx-auto mb-4 border border-rose-500/20">
                        <AlertCircle size={48} className="text-rose-500" />
                    </div>
                    <p className="text-sm text-rose-400 font-bold mb-2">{errorMsg || 'Error desconocido'}</p>
                    <button
                        onClick={() => { setStatus('ready'); setErrorMsg(''); }}
                        className="mt-4 flex items-center gap-2 mx-auto py-3 px-6 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl text-[10px] font-black uppercase tracking-widest text-white transition-all"
                    >
                        <RefreshCw size={14} /> Reintentar
                    </button>
                </div>
            )}
        </motion.div>
    );
};

export default YCloudConnect;
