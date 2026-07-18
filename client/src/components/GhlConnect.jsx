import React, { useState, useEffect } from 'react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Conexión OAuth 2.0 con GoHighLevel (API v2) -- reemplaza la key estática v1,
// que GHL ya no genera para cuentas nuevas. Un click, sin copiar/pegar tokens.
export default function GhlConnect({ instanceId, connected }) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const status = params.get('ghl');
        const reason = params.get('reason');
        if (status === 'success') {
            setNotice('¡GoHighLevel conectado correctamente!');
        } else if (status === 'error') {
            setError(`GoHighLevel rechazó la conexión${reason ? `: ${reason}` : '.'}`);
        }
    }, []);

    const handleConnect = async () => {
        if (!instanceId) {
            setError('Guardá el bot primero para poder conectar GoHighLevel.');
            return;
        }
        setLoading(true);
        setError('');
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/ghl/oauth/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({
                    instanceId,
                    returnTo: `${window.location.pathname}${window.location.search}`
                })
            });
            if (!response.ok || !data?.authorizationUrl) {
                throw new Error(data?.error || 'No se pudo iniciar la conexión con GoHighLevel');
            }
            window.location.href = data.authorizationUrl;
        } catch (e) {
            setLoading(false);
            setError(e.message);
        }
    };

    return (
        <div className="bg-black/20 border border-indigo-500/20 rounded-xl p-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        GoHighLevel (OAuth, recomendado)
                        {connected && <span className="text-green-400 normal-case font-black ml-2">✓ Conectado</span>}
                    </p>
                    <p className="text-[9px] text-slate-500">
                        Conexión oficial vía OAuth 2.0 -- sin copiar/pegar keys. Funciona para cuentas nuevas de GHL.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={handleConnect}
                    disabled={loading || !instanceId}
                    className="shrink-0 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-[11px] font-bold uppercase tracking-wider px-4 py-2 rounded-lg transition-colors"
                >
                    {loading ? 'Redirigiendo...' : connected ? 'Reconectar' : 'Conectar con GoHighLevel'}
                </button>
            </div>
            {error && <p className="text-[9px] text-red-400 mt-2">⚠️ {error}</p>}
            {notice && <p className="text-[9px] text-green-400 mt-2">{notice}</p>}
        </div>
    );
}
