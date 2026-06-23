import React, { useState, useEffect } from 'react';
import { Send, CheckCircle2, AlertCircle, Loader, Webhook, Copy, Check } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function TelegramConnect({ instanceId }) {
    const [status, setStatus] = useState('idle'); // idle, loading, success, error
    const [message, setMessage] = useState('');
    const [isActive, setIsActive] = useState(false);
    const [copied, setCopied] = useState(false);

    const botUsername = import.meta.env.VITE_TELEGRAM_BOT_USERNAME || 'AlexioOfficialBot';
    const startLink = `https://t.me/${botUsername}?start=${instanceId}`;

    useEffect(() => {
        // Verificar si ya está conectado
        const checkStatus = async () => {
            try {
                const { data } = await apiClient.get(`/api/saas/bots/${instanceId}`);
                if (data?.bot?.telegram_bot_token === 'use_global') {
                    setIsActive(true);
                    setStatus('success');
                }
            } catch (err) {
                console.warn('Error al verificar estado de Telegram:', err.message);
            }
        };
        checkStatus();
    }, [instanceId]);

    const handleConnect = async () => {
        setStatus('loading');
        try {
            // Guardar 'use_global' en las credenciales del bot
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'telegram',
                credentials: { telegram_bot_token: 'use_global' }
            });

            setIsActive(true);
            setStatus('success');
            setMessage('✅ Telegram activado con éxito usando el bot oficial.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error al conectar');
        }
    };

    const handleDisconnect = async () => {
        if (!window.confirm('¿Desconectar Telegram? Se detendrán las respuestas automáticas.')) return;
        setStatus('loading');
        try {
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'telegram',
                credentials: { telegram_bot_token: '' }
            });

            setIsActive(false);
            setStatus('idle');
            setMessage('⚠️ Telegram desactivado correctamente.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error al desconectar');
        }
    };

    const handleCopy = () => {
        navigator.clipboard.writeText(startLink);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="space-y-4">
            <div className="bg-blue-500/10 border border-blue-500/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <Send size={16} className="text-[#0088cc]" />
                    Conexión Telegram (Bot Oficial de Alexio)
                </h4>
                
                <p className="text-xs text-slate-300 mb-4 leading-relaxed">
                    Telegram se conecta a través del bot oficial de la plataforma. **No necesitas crear tu propio bot en BotFather ni configurar tokens**. Al activarlo, tus clientes podrán chatear con tu bot usando tu enlace exclusivo.
                </p>

                <div className="space-y-4">
                    {!isActive ? (
                        <button 
                            onClick={handleConnect}
                            disabled={status === 'loading'}
                            className="w-full px-4 py-2.5 bg-[#0088cc] hover:bg-[#0077b3] text-white text-[11px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                            {status === 'loading' ? <Loader className="animate-spin" size={14} /> : <Webhook size={14} />}
                            Activar Conector Telegram
                        </button>
                    ) : (
                        <div className="space-y-3">
                            <div className="p-3 bg-black/40 border border-white/5 rounded-lg">
                                <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Tu Enlace Exclusivo para Clientes</label>
                                <div className="flex gap-2">
                                    <input 
                                        type="text" 
                                        readOnly
                                        value={startLink}
                                        className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none text-xs font-mono select-all"
                                    />
                                    <button 
                                        onClick={handleCopy}
                                        className="px-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-all flex items-center justify-center"
                                        title="Copiar Enlace"
                                    >
                                        {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                    </button>
                                </div>
                                <span className="block text-[9px] text-slate-500 mt-1.5">
                                    Cuando tus clientes hagan clic en este enlace e inicien el bot, la IA les responderá bajo el contexto y base de conocimientos de tu empresa.
                                </span>
                            </div>

                            <button 
                                onClick={handleDisconnect}
                                disabled={status === 'loading'}
                                className="w-full px-4 py-2 bg-red-950/40 hover:bg-red-900/40 text-red-400 border border-red-900/30 text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                {status === 'loading' && <Loader className="animate-spin" size={14} />}
                                Desactivar Telegram
                            </button>
                        </div>
                    )}
                </div>

                {message && (
                    <div className={`mt-3 p-3 text-xs rounded-lg flex items-start gap-2 ${status === 'error' ? 'bg-red-500/10 text-red-400 border border-red-500/20' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'}`}>
                        {status === 'error' ? <AlertCircle size={14} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}
                        {message}
                    </div>
                )}
            </div>
        </div>
    );
}
