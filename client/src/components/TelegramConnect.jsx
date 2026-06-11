import React, { useState } from 'react';
import { Send, CheckCircle2, AlertCircle, Loader, Webhook } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function TelegramConnect({ instanceId }) {
    const [token, setToken] = useState('');
    const [status, setStatus] = useState('idle'); // idle, loading, success, error
    const [message, setMessage] = useState('');

    const handleConnect = async () => {
        if (!token.trim()) return;
        setStatus('loading');
        
        try {
            // Guardar token en el bot (usando endpoint general o especifico)
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'telegram',
                credentials: { telegram_bot_token: token }
            });

            // Registrar Webhook
            const webhookUrl = `${window.location.origin}/api/telegram/webhook/${instanceId}`;
            const { data } = await apiClient.post('/api/telegram/webhook/set-webhook', {
                botToken: token,
                webhookUrl
            });

            setStatus('success');
            setMessage('✅ Telegram conectado y Webhook registrado: ' + (data.description || 'OK'));
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-blue-500/10 border border-blue-500/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <Send size={16} className="text-[#0088cc]" />
                    Configuración de Telegram
                </h4>
                
                <ol className="text-xs text-slate-300 space-y-2 mb-4 list-decimal list-inside">
                    <li>Abre Telegram y busca a <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="text-blue-400 font-bold hover:underline">@BotFather</a></li>
                    <li>Envía el comando <code className="bg-black/30 px-1 py-0.5 rounded text-blue-300">/newbot</code> y sigue los pasos</li>
                    <li>Copia el <strong>HTTP API Token</strong> que te proporciona al final</li>
                </ol>

                <div className="space-y-3">
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Token del Bot</label>
                        <input 
                            type="password" 
                            value={token}
                            onChange={(e) => setToken(e.target.value)}
                            placeholder="Ej: 123456789:ABCdefGHIjklmNOPqrstUVWxyz"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#0088cc]/50 transition-all text-xs font-mono"
                        />
                    </div>

                    <button 
                        onClick={handleConnect}
                        disabled={status === 'loading' || !token.trim()}
                        className="w-full px-4 py-2 bg-[#0088cc] hover:bg-[#0077b3] text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {status === 'loading' ? <Loader className="animate-spin" size={14} /> : <Webhook size={14} />}
                        Conectar y Activar Webhook
                    </button>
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
