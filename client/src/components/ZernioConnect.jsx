import React, { useState, useEffect } from 'react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Conector Zernio -- BSP unificado que resuelve WhatsApp, Instagram y
// Facebook con un solo login (Zernio aloja toda la UI de Meta, sin
// FB.login() ni SDK propio de nuestro lado -- ver server/utils/zernioConnect.js).
// Un click por plataforma, redirect completo (mismo patrón que GhlConnect.jsx).
const PLATFORMS = [
    { id: 'whatsapp', label: 'WhatsApp', icon: '💬', desc: 'Coexistence (tu WhatsApp Business App) o Cloud API estándar.' },
    { id: 'instagram', label: 'Instagram', icon: '📸', desc: 'Mensajes directos de tu cuenta profesional de Instagram.' },
    { id: 'facebook', label: 'Facebook Messenger', icon: '📘', desc: 'Mensajes directos de tu Página de Facebook.' }
];

export default function ZernioConnect({ instanceId }) {
    const [loadingPlatform, setLoadingPlatform] = useState(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const status = params.get('zernio');
        const reason = params.get('reason');
        const platform = params.get('platform');
        if (status === 'success') {
            setNotice(`¡${platform || 'Canal'} conectado correctamente vía Zernio!`);
        } else if (status === 'error') {
            setError(`Zernio rechazó la conexión${reason ? `: ${reason}` : '.'}`);
        }
    }, []);

    const handleConnect = async (platform) => {
        if (!instanceId) {
            setError('Guardá el bot primero para poder conectar Zernio.');
            return;
        }
        setLoadingPlatform(platform);
        setError('');
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/zernio/oauth/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({
                    instanceId,
                    platform,
                    returnTo: `${window.location.pathname}${window.location.search}`
                })
            });
            if (!response.ok || !data?.authorizationUrl) {
                throw new Error(data?.error || 'No se pudo iniciar la conexión con Zernio');
            }
            window.location.href = data.authorizationUrl;
        } catch (e) {
            setLoadingPlatform(null);
            setError(e.message);
        }
    };

    return (
        <div className="w-full max-w-xl mx-auto">
            <div className="bg-purple-500/10 w-20 h-20 rounded-[2rem] flex items-center justify-center mb-6 mx-auto border border-purple-500/20">
                <span className="text-4xl">⚡</span>
            </div>
            <h2 className="text-2xl font-bold mb-2 text-white text-center">Zernio</h2>
            <p className="text-sm text-slate-400 mb-8 max-w-sm mx-auto text-center">
                Conectá WhatsApp, Instagram o Facebook con un solo login -- Zernio
                gestiona el alta ante Meta por vos, sin App Review ni tokens manuales.
            </p>

            <div className="flex flex-col gap-3">
                {PLATFORMS.map((p) => (
                    <button
                        key={p.id}
                        type="button"
                        onClick={() => handleConnect(p.id)}
                        disabled={loadingPlatform !== null || !instanceId}
                        className="flex items-center gap-4 bg-black/20 hover:bg-black/30 border border-purple-500/20 disabled:opacity-50 disabled:cursor-not-allowed rounded-2xl p-4 text-left transition-colors"
                    >
                        <span className="text-3xl">{p.icon}</span>
                        <div className="flex-1">
                            <p className="text-sm font-bold text-white">{p.label}</p>
                            <p className="text-[10px] text-slate-500">{p.desc}</p>
                        </div>
                        <span className="text-[10px] font-black uppercase tracking-widest text-purple-400 shrink-0">
                            {loadingPlatform === p.id ? 'Redirigiendo...' : 'Conectar'}
                        </span>
                    </button>
                ))}
            </div>

            {error && <p className="text-[11px] text-red-400 mt-4 text-center">⚠️ {error}</p>}
            {notice && <p className="text-[11px] text-green-400 mt-4 text-center">{notice}</p>}
        </div>
    );
}
