import React, { useState, useEffect } from 'react';
import { Lock, Code, Copy, CheckCircle, ExternalLink } from 'lucide-react';
import api from '../../api';
import { useAuth } from '../../auth/AuthContext';

export default function WebChatConfig() {
    const { user } = useAuth();
    const [billingData, setBillingData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [copied, setCopied] = useState(false);
    const [allowedOriginsText, setAllowedOriginsText] = useState('');
    const [savingOrigins, setSavingOrigins] = useState(false);
    const [originsSaved, setOriginsSaved] = useState(false);

    useEffect(() => {
        loadBilling();
        loadWebchatConfig();
    }, []);

    const loadBilling = async () => {
        try {
            const { data } = await api.get('/api/billing/status');
            setBillingData(data);
        } catch (err) {
            console.error('Error cargando billing para WebChat', err);
        } finally {
            setLoading(false);
        }
    };

    const loadWebchatConfig = async () => {
        try {
            const { data } = await api.get('/api/saas/webchat-config');
            setAllowedOriginsText((data?.allowedOrigins || []).join('\n'));
        } catch (err) {
            console.error('Error cargando dominios permitidos de WebChat', err);
        }
    };

    const handleSaveOrigins = async () => {
        setSavingOrigins(true);
        try {
            const allowedOrigins = allowedOriginsText
                .split('\n')
                .map(d => d.trim())
                .filter(Boolean);
            const { data } = await api.post('/api/saas/webchat-config', { allowedOrigins });
            setAllowedOriginsText((data?.allowedOrigins || []).join('\n'));
            setOriginsSaved(true);
            setTimeout(() => setOriginsSaved(false), 2500);
        } catch (err) {
            alert('Error guardando dominios permitidos: ' + (err?.response?.data?.error || err.message));
        } finally {
            setSavingOrigins(false);
        }
    };

    const handleSubscribe = async () => {
        try {
            const { data } = await api.post('/billing/create-checkout-session', { plan: 'webchat_addon', provider: 'stripe' });
            if (data.url) window.location.href = data.url;
        } catch (err) {
            alert('Error iniciando suscripción.');
        }
    };

    if (loading) return <div className="p-8 text-center text-slate-400">Cargando módulo...</div>;

    // Read tenantId from auth context (JWT), fallback to localStorage for compatibility
    const tenantId = user?.tenantId
        || user?.user_metadata?.tenantId
        || localStorage.getItem('alex_io_tenant')
        || null;

    const isEnabled = billingData?.webchat_enabled;

    const embedCode = tenantId
        ? `<!-- ALEX IO WebChat Widget -->\n<script src="https://alexio.online/widget.js" data-tenant-id="${tenantId}"></script>\n<!-- End ALEX IO -->`
        : `<!-- ERROR: No se pudo detectar tu Tenant ID.\n     Cerrá sesión y volvé a entrar para regenerar el código. -->`;

    const handleCopy = () => {
        navigator.clipboard.writeText(embedCode);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="max-w-4xl mx-auto p-6">
            <h2 className="text-2xl font-black text-white mb-6">Configuración de WebChat B2B</h2>

            {!isEnabled ? (
                <div className="bg-slate-900 border border-slate-700 rounded-2xl p-8 text-center flex flex-col items-center justify-center relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-8 opacity-5">
                        <Lock size={150} />
                    </div>
                    
                    <div className="w-16 h-16 bg-slate-800 rounded-full flex items-center justify-center mb-4 z-10 border border-slate-700 shadow-xl">
                        <Lock className="text-slate-400" size={24} />
                    </div>
                    
                    <h3 className="text-xl font-bold text-white mb-2 z-10">Módulo Bloqueado</h3>
                    <p className="text-slate-400 max-w-md mx-auto mb-8 z-10">
                        Integra todo el poder de tu bot inteligente directamente en tu sitio web. Aumenta la retención y captura leads automáticamente las 24 horas.
                    </p>

                    <button 
                        onClick={handleSubscribe}
                        className="bg-sky-600 hover:bg-sky-500 text-white font-bold py-3 px-8 rounded-xl z-10 shadow-lg shadow-sky-900/20 transition-all flex items-center gap-2"
                    >
                        Desbloquear Módulo WebChat ($49/mes)
                    </button>
                </div>
            ) : (
                <div className="space-y-6">
                    <div className="bg-slate-800 border border-emerald-900/50 rounded-xl p-6 shadow-lg relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-2 h-full bg-emerald-500"></div>
                        <h3 className="text-lg font-bold text-white mb-2 flex items-center gap-2">
                            <CheckCircle className="text-emerald-500" size={20} /> Módulo Activo
                        </h3>
                        <p className="text-sm text-slate-400">
                            Tu widget de WebChat está listo para usarse. Copia el siguiente código e insértalo antes de la etiqueta <code>&lt;/body&gt;</code> de tu sitio web.
                        </p>
                    </div>

                    <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
                        <div className="bg-slate-800/80 px-4 py-3 border-b border-slate-700 flex justify-between items-center">
                            <span className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                <Code size={14} /> Código de Integración
                            </span>
                            <button 
                                onClick={handleCopy}
                                className="flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 font-bold"
                            >
                                {copied ? <><CheckCircle size={14} /> Copiado</> : <><Copy size={14} /> Copiar Código</>}
                            </button>
                        </div>
                        <div className="p-4 bg-black/50">
                            <pre className="text-sm text-emerald-400 font-mono overflow-x-auto">
                                <code>{embedCode}</code>
                            </pre>
                        </div>
                    </div>

                    <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 mt-6">
                        <h3 className="text-md font-bold text-white mb-2">Dominios Permitidos (Opcional)</h3>
                        <p className="text-sm text-slate-400 mb-4">
                            Por defecto, cualquiera que copie este código puede embeberlo en otro sitio y
                            consumir tu cuota de mensajes. Si cargás uno o más dominios acá, el widget solo
                            va a responder cuando se cargue desde esos sitios. Dejalo vacío para no restringir nada.
                        </p>
                        <textarea
                            value={allowedOriginsText}
                            onChange={e => setAllowedOriginsText(e.target.value)}
                            placeholder={'ejemplo.com\nwww.ejemplo.com'}
                            rows={3}
                            className="w-full px-4 py-3 bg-slate-950 border border-slate-700 rounded-xl text-white text-sm font-mono focus:outline-none focus:border-sky-500"
                        />
                        <p className="text-[10px] text-slate-500 mt-1 mb-3">Un dominio por línea, sin https:// (máx. 10).</p>
                        <div className="flex items-center gap-3">
                            <button
                                onClick={handleSaveOrigins}
                                disabled={savingOrigins}
                                className="px-4 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded-lg text-sm font-bold transition-colors"
                            >
                                {savingOrigins ? 'Guardando...' : 'Guardar Dominios'}
                            </button>
                            {originsSaved && (
                                <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
                                    <CheckCircle size={14} /> Guardado
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 mt-6">
                        <h3 className="text-md font-bold text-white mb-4">Recomendaciones de Integración</h3>
                        <ul className="space-y-3 text-sm text-slate-400">
                            <li className="flex items-start gap-2">
                                <div className="mt-0.5 min-w-[6px] h-[6px] rounded-full bg-amber-500"></div>
                                <p>Asegúrate de que tu sitio web permita conexiones HTTPS seguras.</p>
                            </li>
                            <li className="flex items-start gap-2">
                                <div className="mt-0.5 min-w-[6px] h-[6px] rounded-full bg-amber-500"></div>
                                <p>El widget ya está conectado a tu conocimiento de IA. Las conversaciones aquí consumirán tokens de la misma forma que WhatsApp.</p>
                            </li>
                            <li className="flex items-start gap-2">
                                <div className="mt-0.5 min-w-[6px] h-[6px] rounded-full bg-amber-500"></div>
                                <p>Si tienes problemas técnicos, contáctanos a soporte con tu <strong>Tenant ID</strong>.</p>
                            </li>
                        </ul>
                    </div>
                </div>
            )}
        </div>
    );
}
