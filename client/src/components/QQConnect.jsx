import React, { useState } from 'react';
import { Bot, CheckCircle2, AlertCircle, Loader, Save } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function QQConnect({ instanceId }) {
    const [appId, setAppId] = useState('');
    const [appSecret, setAppSecret] = useState('');
    const [status, setStatus] = useState('idle');
    const [message, setMessage] = useState('');

    const handleConnect = async () => {
        if (!appId.trim() || !appSecret.trim()) return;
        setStatus('loading');
        
        try {
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'qq',
                credentials: { 
                    qq_app_id: appId,
                    qq_app_secret: appSecret
                }
            });

            setStatus('success');
            setMessage('✅ Credenciales de QQ guardadas correctamente. Configura el Webhook en QQ Bot Platform.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-[#12B7F5]/10 border border-[#12B7F5]/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <Bot size={16} className="text-[#12B7F5]" />
                    Configuración de QQ (Tencent)
                </h4>
                
                <ol className="text-xs text-slate-300 space-y-2 mb-4 list-decimal list-inside">
                    <li>Ingresa a la <a href="https://q.qq.com/" target="_blank" rel="noreferrer" className="text-[#12B7F5] font-bold hover:underline">Plataforma Abierta de QQ</a> (Tencent)</li>
                    <li>Crea un bot de mensajería para obtener el <strong>AppID</strong> y <strong>AppSecret</strong></li>
                    <li>Configura este Webhook URL para recibir eventos C2C (Client-to-Client): <br/><code className="bg-black/30 px-1 py-0.5 rounded text-[#12B7F5] block mt-1">{window.location.origin}/api/qq/webhook/{instanceId || ''}</code></li>
                </ol>

                <div className="space-y-3">
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">QQ App ID</label>
                        <input 
                            type="text" 
                            value={appId}
                            onChange={(e) => setAppId(e.target.value)}
                            placeholder="102030405"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#12B7F5]/50 transition-all text-xs font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">QQ App Secret</label>
                        <input 
                            type="password" 
                            value={appSecret}
                            onChange={(e) => setAppSecret(e.target.value)}
                            placeholder="xxyyzz112233..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#12B7F5]/50 transition-all text-xs font-mono"
                        />
                    </div>

                    <button 
                        onClick={handleConnect}
                        disabled={status === 'loading' || !appId.trim() || !appSecret.trim()}
                        className="w-full px-4 py-2 bg-[#12B7F5] hover:bg-[#0EA5E9] text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {status === 'loading' ? <Loader className="animate-spin" size={14} /> : <Save size={14} />}
                        Guardar Configuración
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
