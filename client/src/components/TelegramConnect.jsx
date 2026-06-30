import React, { useState, useEffect } from 'react';
import { Send, CheckCircle, AlertTriangle, Loader2, ExternalLink, Unplug, Copy, MessageCircle } from 'lucide-react';
import api from '../api';

export default function TelegramConnect({ instanceId, botName }) {
    const [botToken, setBotToken] = useState('');
    const [status, setStatus] = useState({ connected: false, username: null, webhookUrl: null });
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        loadStatus();
    }, [instanceId]);

    const loadStatus = async () => {
        setLoading(true);
        setError('');
        try {
            const { data } = await api.get(`/api/telegram/bot-status/${instanceId}`);
            setStatus(data);
        } catch (err) {
            // Silencioso si no existe
            if (err.response?.status !== 404) {
                console.error('Error fetching Telegram status:', err);
            }
        } finally {
            setLoading(false);
        }
    };

    const handleConnect = async (e) => {
        e.preventDefault();
        setError('');
        setActionLoading(true);
        try {
            const { data } = await api.post('/api/telegram/set-webhook', {
                botId: instanceId,
                botToken: botToken.trim()
            });
            
            if (data.success) {
                setStatus({ connected: true, username: data.bot_username, webhookUrl: data.webhook_url });
                setBotToken(''); // Limpiar token por seguridad
            }
        } catch (err) {
            setError(err.response?.data?.error || 'Token inválido o error de conexión. Verifica el token.');
        } finally {
            setActionLoading(false);
        }
    };

    const handleDisconnect = async () => {
        if (!window.confirm('¿Seguro que quieres desconectar este bot de Telegram?')) return;
        
        setActionLoading(true);
        try {
            // Podríamos crear un endpoint /api/telegram/disconnect, 
            // pero para este MVP asumimos que el usuario lo remueve o lo desactiva manualmente.
            alert("Contacta a soporte para desactivar el webhook por completo.");
        } catch (err) {
            console.error(err);
        } finally {
            setActionLoading(false);
        }
    };

    const copyToClipboard = (text) => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-slate-400">
                <Loader2 size={32} className="animate-spin mb-4 text-[#0088cc]" />
                <p>Cargando estado de Telegram...</p>
            </div>
        );
    }

    if (status.connected) {
        return (
            <div className="bg-slate-900 border border-[#0088cc]/30 rounded-2xl p-8 max-w-3xl mx-auto">
                <div className="flex items-center gap-4 mb-6">
                    <div className="w-16 h-16 bg-[#0088cc] rounded-full flex items-center justify-center shadow-[0_0_20px_rgba(0,136,204,0.4)]">
                        <Send className="text-white" size={32} />
                    </div>
                    <div>
                        <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                            Telegram Bot <CheckCircle size={20} className="text-emerald-500" />
                        </h2>
                        <p className="text-emerald-400 font-medium">Tu bot está activo y conectado.</p>
                    </div>
                </div>

                <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 mb-6">
                    <h3 className="text-sm text-slate-400 mb-2 uppercase tracking-wider font-bold">Link directo para tus clientes</h3>
                    <div className="flex items-center gap-3 bg-slate-900 border border-slate-700 rounded-lg p-3">
                        <MessageCircle className="text-slate-400" size={20} />
                        <span className="text-white font-mono flex-1 text-lg">t.me/{status.username}</span>
                        <button 
                            onClick={() => copyToClipboard(`https://t.me/${status.username}`)}
                            className="bg-slate-700 hover:bg-slate-600 p-2 rounded text-white transition-colors flex items-center gap-2 text-sm font-bold"
                        >
                            {copied ? <CheckCircle size={16} className="text-emerald-400" /> : <Copy size={16} />}
                            {copied ? 'Copiado' : 'Copiar Link'}
                        </button>
                        <a 
                            href={`https://t.me/${status.username}`} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="bg-[#0088cc] hover:bg-[#0077b3] p-2 rounded text-white transition-colors"
                        >
                            <ExternalLink size={16} />
                        </a>
                    </div>
                </div>

                <div className="flex justify-end">
                    <button 
                        onClick={handleDisconnect}
                        disabled={actionLoading}
                        className="flex items-center gap-2 text-slate-400 hover:text-red-400 transition-colors text-sm font-bold px-4 py-2"
                    >
                        <Unplug size={16} />
                        Desconectar Bot
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="max-w-4xl mx-auto space-y-8">
            <div className="flex items-center gap-3">
                <Send className="text-[#0088cc]" size={32} />
                <h2 className="text-2xl font-black text-white">Conectar Bot de Telegram</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Paso 1: Instrucciones */}
                <div className="bg-slate-800 border border-slate-700 p-6 rounded-2xl">
                    <h3 className="text-lg font-bold text-white mb-4">1. Crea tu Bot en Telegram</h3>
                    <ul className="space-y-4 text-slate-300">
                        <li className="flex gap-3">
                            <span className="bg-slate-700 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0">1</span>
                            <p>Abre Telegram y busca <a href="https://t.me/botfather" target="_blank" rel="noopener noreferrer" className="text-[#0088cc] hover:underline">@BotFather</a></p>
                        </li>
                        <li className="flex gap-3">
                            <span className="bg-slate-700 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0">2</span>
                            <p>Escribe <code>/newbot</code> y sigue las instrucciones para ponerle un nombre.</p>
                        </li>
                        <li className="flex gap-3">
                            <span className="bg-slate-700 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0">3</span>
                            <p>Copia el <strong>HTTP API Token</strong> que te dará al finalizar.</p>
                        </li>
                    </ul>
                    
                    <div className="mt-6 p-4 bg-slate-900 border border-slate-700 rounded-lg">
                        <p className="text-xs text-slate-500 font-mono">Ejemplo de token:<br/>1234567890:AAH..._xyz</p>
                    </div>
                </div>

                {/* Paso 2: Formulario */}
                <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl">
                    <h3 className="text-lg font-bold text-white mb-4">2. Vincula tu Token</h3>
                    
                    {error && (
                        <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg flex items-center gap-2 mb-4 text-sm">
                            <AlertTriangle size={16} />
                            {error}
                        </div>
                    )}

                    <form onSubmit={handleConnect} className="space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-slate-400 mb-1">Nombre interno del Bot</label>
                            <input 
                                type="text" 
                                value={botName || 'Mi Bot'} 
                                disabled
                                className="w-full bg-black/50 border border-slate-700 text-slate-500 rounded-lg p-3 text-sm"
                            />
                        </div>
                        
                        <div>
                            <label className="block text-sm font-bold text-white mb-1">Bot Token</label>
                            <input 
                                type="password" 
                                required
                                value={botToken}
                                onChange={(e) => setBotToken(e.target.value)}
                                placeholder="Pega el token de @BotFather aquí"
                                className="w-full bg-slate-800 border border-slate-600 text-white rounded-lg p-3 font-mono focus:border-[#0088cc] focus:outline-none focus:ring-1 focus:ring-[#0088cc]"
                            />
                            <p className="text-xs text-slate-500 mt-2">Este token será cifrado y almacenado de forma segura.</p>
                        </div>

                        <button 
                            type="submit"
                            disabled={actionLoading || !botToken}
                            className="w-full bg-[#0088cc] hover:bg-[#0077b3] disabled:opacity-50 text-white font-bold py-3 rounded-lg flex items-center justify-center gap-2 transition-colors mt-2"
                        >
                            {actionLoading ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                            {actionLoading ? 'Conectando...' : 'Conectar Bot'}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}
